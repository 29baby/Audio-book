import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  GripVertical,
  HardDrive,
  Headphones,
  Heart,
  Home,
  Library,
  ListMusic,
  ListPlus,
  ListStart,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Share,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  MUSIC_CATALOG,
  MUSIC_GENRES,
  resolveDirectMusicStreamUrl,
  type MusicGenre,
  type MusicTrack,
} from '../data/musicCatalog';
import { musicEngine, type MusicPlayerState } from '../services/musicEngine';
import {
  ensureTrackCover,
  getCachedTrackCoverUrl,
  subscribeTrackCovers,
} from '../services/musicCoverStore';
import { formatBytes, shareOfflineTrackToFiles } from '../services/musicOfflineStore';
import {
  getArtistProfileByKey,
  getPrimaryArtistProfileForTrack,
  getQualifiedArtistProfiles,
  trackMatchesAnyArtist,
  type ArtistProfile,
} from '../utils/musicArtists';
import { ArtistMosaicThumb, ArtistProfileView } from './ArtistProfileView';
import { MusicPreviewPage } from './MusicPreviewPage';
import { SongCoverThumb } from './SongCoverThumb';
import { SongOptionsSheet } from './SongOptionsSheet';

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

type MusicNavTab = 'home' | 'browse' | 'artists' | 'favorites' | 'offline' | 'library' | 'queue';
type LibrarySubTab = 'favorites' | 'offline' | 'saved';
type ArtistSort = 'songs' | 'liked' | 'name';

interface QueueRowMetric {
  pos: number;
  queueIndex: number;
  topInList: number;
  height: number;
  bottomInList: number;
  midInList: number;
}

interface QueueDragUiState {
  fromPos: number;
  toPos: number;
  deltaY: number;
  rowHeight: number;
  trackTitle: string;
}

interface QueueDragSession {
  mode: 'pending' | 'dragging';
  inputKind: 'touch' | 'mouse';
  touchId: number | null;
  fromPos: number;
  fromQueueIndex: number;
  trackTitle: string;
  startClientX: number;
  startClientY: number;
  startPointerInList: number;
  rows: QueueRowMetric[];
  toPos: number;
  deltaY: number;
  timerId: number | null;
}

interface MusicNowPlayingPageProps {
  initialArtistKey?: string | null;
  onClearInitialArtistKey?: () => void;
  onBackToLibrary: () => void;
}

export function MusicNowPlayingPage({
  initialArtistKey,
  onClearInitialArtistKey,
}: MusicNowPlayingPageProps) {
  const [state, setState] = useState<MusicPlayerState>(() => musicEngine.getState());
  const [coverVersion, setCoverVersion] = useState(0);
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const [sharingTrackId, setSharingTrackId] = useState<string | null>(null);

  const [navTab, setNavTab] = useState<MusicNavTab>('home');
  const [libraryTab, setLibraryTab] = useState<LibrarySubTab>('favorites');
  const [selectedGenre, setSelectedGenre] = useState<MusicGenre | 'All'>('All');
  const [browseQuery, setBrowseQuery] = useState('');
  const [artistQuery, setArtistQuery] = useState('');
  const [artistSort, setArtistSort] = useState<ArtistSort>('songs');
  const [selectedArtistKey, setSelectedArtistKey] = useState<string | null>(
    initialArtistKey ?? null
  );
  const [favoritesQuery, setFavoritesQuery] = useState('');
  const [favoritesGenreFilter, setFavoritesGenreFilter] = useState<MusicGenre | 'All'>('All');
  const [offlineQuery, setOfflineQuery] = useState('');
  const [offlineGenreFilter, setOfflineGenreFilter] = useState<MusicGenre | 'All'>('All');
  const [confirmClearOffline, setConfirmClearOffline] = useState(false);
  const [batchDownloading, setBatchDownloading] = useState(false);

  const [showPreviewPage, setShowPreviewPage] = useState(false);
  const [previewInitialTrack, setPreviewInitialTrack] = useState<MusicTrack | null>(null);
  const [sheetTrack, setSheetTrack] = useState<MusicTrack | null>(null);
  const [sheetContextTracks, setSheetContextTracks] = useState<MusicTrack[]>([]);
  const [queueDragUi, setQueueDragUi] = useState<QueueDragUiState | null>(null);
  const [toastNotice, setToastNotice] = useState<{ text: string; actionTab?: MusicNavTab } | null>(
    null
  );

  const workspaceTopRef = useRef<HTMLDivElement | null>(null);
  const queueListRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const songLongPressTimerRef = useRef<number | null>(null);
  const songPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const queueDragSessionRef = useRef<QueueDragSession | null>(null);
  const lastDragClientRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  useEffect(() => {
    return subscribeTrackCovers(() => setCoverVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    if (navTab === 'offline' || (navTab === 'library' && libraryTab === 'offline')) {
      void musicEngine.refreshOfflineIndex();
    }
  }, [navTab, libraryTab]);

  useEffect(() => {
    if (initialArtistKey) {
      setSelectedArtistKey(initialArtistKey);
      setNavTab('artists');
      setShowPreviewPage(false);
      onClearInitialArtistKey?.();
      requestAnimationFrame(() => {
        workspaceTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [initialArtistKey, onClearInitialArtistKey]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (songLongPressTimerRef.current !== null) window.clearTimeout(songLongPressTimerRef.current);
      const s = queueDragSessionRef.current;
      if (s?.timerId !== null && s?.timerId !== undefined) window.clearTimeout(s.timerId);
      queueDragSessionRef.current = null;
      document.body.style.userSelect = '';
    };
  }, []);

  const showActionToast = (text: string, actionTab?: MusicNavTab) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToastNotice({ text, actionTab });
    toastTimerRef.current = window.setTimeout(() => {
      setToastNotice(null);
    }, 3600);
  };

  const showActionToastRef = useRef(showActionToast);
  showActionToastRef.current = showActionToast;

  const updateQueueDragAt = (clientX: number, clientY: number) => {
    lastDragClientRef.current = { x: clientX, y: clientY };
    const s = queueDragSessionRef.current;
    if (!s) return;

    if (s.mode === 'pending') {
      const dist = Math.hypot(clientX - s.startClientX, clientY - s.startClientY);
      if (dist > 10) {
        if (s.timerId !== null) window.clearTimeout(s.timerId);
        queueDragSessionRef.current = null;
      }
      return;
    }

    const listEl = queueListRef.current;
    if (!listEl || s.rows.length === 0) return;

    const listRect = listEl.getBoundingClientRect();
    const currentInList = clientY - listRect.top;
    const fromRow = s.rows.find((r) => r.pos === s.fromPos);
    const firstRow = s.rows[0];
    const lastRow = s.rows[s.rows.length - 1];
    if (!fromRow || !firstRow || !lastRow) return;

    const minDelta = firstRow.topInList - fromRow.topInList;
    const maxDelta = lastRow.bottomInList - fromRow.bottomInList;
    const rawDelta = currentInList - s.startPointerInList;
    const deltaY = Math.max(minDelta - 6, Math.min(maxDelta + 6, rawDelta));
    const draggedMid = fromRow.midInList + deltaY;

    let toPos = lastRow.pos;
    if (draggedMid < firstRow.topInList) {
      toPos = firstRow.pos;
    } else {
      for (let i = 0; i < s.rows.length; i += 1) {
        if (draggedMid <= s.rows[i].bottomInList) {
          toPos = s.rows[i].pos;
          break;
        }
      }
    }

    s.deltaY = deltaY;
    s.toPos = toPos;
    setQueueDragUi({
      fromPos: s.fromPos,
      toPos,
      deltaY,
      rowHeight: fromRow.height,
      trackTitle: s.trackTitle,
    });
  };

  // Global touch + mouse listeners for smooth, non-cancelling queue reordering
  useEffect(() => {
    const finishQueueSession = (commit: boolean) => {
      const s = queueDragSessionRef.current;
      if (!s) return;
      queueDragSessionRef.current = null;
      if (s.timerId !== null) {
        window.clearTimeout(s.timerId);
        s.timerId = null;
      }
      document.body.style.userSelect = '';

      if (s.mode === 'dragging') {
        suppressClickUntilRef.current = Date.now() + 450;
        if (commit && s.toPos !== s.fromPos) {
          const targetRow = s.rows.find((r) => r.pos === s.toPos);
          if (targetRow && targetRow.queueIndex !== s.fromQueueIndex) {
            musicEngine.moveQueueItem(s.fromQueueIndex, targetRow.queueIndex);
            showActionToastRef.current(
              `Moved "${s.trackTitle}" to #${s.toPos + 1}`
            );
          }
        }
        setQueueDragUi(null);
      }
    };

    const findMatchingTouch = (list: TouchList, touchId: number | null): Touch | null => {
      if (touchId === null) return null;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].identifier === touchId) return list[i];
      }
      return null;
    };

    const onTouchMove = (e: TouchEvent) => {
      const s = queueDragSessionRef.current;
      if (!s || s.inputKind !== 'touch') return;
      const touch = findMatchingTouch(e.touches, s.touchId);
      if (!touch) return;
      if (s.mode === 'dragging' && e.cancelable) {
        e.preventDefault();
      }
      updateQueueDragAt(touch.clientX, touch.clientY);
    };

    const onTouchEnd = (e: TouchEvent) => {
      const s = queueDragSessionRef.current;
      if (!s || s.inputKind !== 'touch') return;
      if (findMatchingTouch(e.changedTouches, s.touchId)) {
        finishQueueSession(true);
      }
    };

    const onTouchCancel = (e: TouchEvent) => {
      const s = queueDragSessionRef.current;
      if (!s || s.inputKind !== 'touch') return;
      if (findMatchingTouch(e.changedTouches, s.touchId)) {
        finishQueueSession(s.mode === 'dragging');
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const s = queueDragSessionRef.current;
      if (!s || s.inputKind !== 'mouse') return;
      if (s.mode === 'dragging' && e.cancelable) {
        e.preventDefault();
      }
      updateQueueDragAt(e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const s = queueDragSessionRef.current;
      if (!s || s.inputKind !== 'mouse') return;
      finishQueueSession(true);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const s = queueDragSessionRef.current;
      if (!s || s.inputKind !== 'mouse') return;
      finishQueueSession(false);
    };

    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    return () => {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, []);

  // Gentle auto-scroll near viewport top/bottom while dragging a queued song
  const isQueueDragging = queueDragUi !== null;
  useEffect(() => {
    if (!isQueueDragging) return;
    let rafId = 0;
    const step = () => {
      const y = lastDragClientRef.current.y;
      let scrolled = false;
      if (y > 0 && y < 90) {
        window.scrollBy({ top: -9 });
        scrolled = true;
      } else if (y > window.innerHeight - 90) {
        window.scrollBy({ top: 9 });
        scrolled = true;
      }
      if (scrolled) {
        updateQueueDragAt(lastDragClientRef.current.x, lastDragClientRef.current.y);
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isQueueDragging]);

  const trackById = useMemo(
    () => new Map(MUSIC_CATALOG.map((t) => [t.id, t])),
    []
  );
  const allMusicGenres = useMemo<MusicGenre[]>(
    () => MUSIC_GENRES.filter((g): g is MusicGenre => g !== 'All'),
    []
  );

  const favoriteIdSet = useMemo(
    () => new Set(state.favoriteIds),
    [state.favoriteIds]
  );
  const downloadedIdSet = useMemo(
    () => new Set(state.downloadedIds),
    [state.downloadedIds]
  );
  const savedGenreSet = useMemo(
    () => new Set<MusicGenre>(state.savedGenres),
    [state.savedGenres]
  );
  const savedArtistSet = useMemo(
    () => new Set(state.savedArtists),
    [state.savedArtists]
  );

  const trackByTitleArtist = useMemo(() => {
    const map = new Map<string, MusicTrack>();
    for (const t of MUSIC_CATALOG) {
      const key = `${t.title.trim().toLowerCase()}::${t.artist.trim().toLowerCase()}`;
      if (!map.has(key)) map.set(key, t);
    }
    return map;
  }, []);

  const offlineMetaById = useMemo(
    () => new Map(state.offlineMeta.map((m) => [m.id, m])),
    [state.offlineMeta]
  );

  // Catalog subsets (includes legacy v1 offline tracks via title+artist or metadata fallback)
  const offlineTracks = useMemo(() => {
    const out: MusicTrack[] = [];
    const seen = new Set<string>();
    const candidateIds: string[] = [];
    for (const id of state.downloadedIds) candidateIds.push(id);
    for (const m of state.offlineMeta) candidateIds.push(m.id);

    for (const id of candidateIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const exact = trackById.get(id);
      if (exact) {
        out.push(exact);
        continue;
      }
      const meta = offlineMetaById.get(id);
      if (!meta) continue;
      const key = `${meta.title.trim().toLowerCase()}::${meta.artist.trim().toLowerCase()}`;
      const matched = trackByTitleArtist.get(key);
      if (matched) {
        out.push({
          ...matched,
          id: meta.id,
        });
        continue;
      }
      out.push({
        id: meta.id,
        title: meta.title || 'Untitled Track',
        artist: meta.artist || 'Unknown Artist',
        genre: (meta.genre || 'Hits') as MusicGenre,
        streamUrl: resolveDirectMusicStreamUrl(meta.id),
      });
    }
    return out;
  }, [state.downloadedIds, state.offlineMeta, offlineMetaById, trackById, trackByTitleArtist]);

  const localOfflineIdSet = useMemo(
    () => new Set(offlineTracks.map((t) => t.id)),
    [offlineTracks]
  );

  const cloudOnlyOfflineTracks = useMemo(() => {
    const out: MusicTrack[] = [];
    const seen = new Set<string>();
    for (const id of state.cloudDownloadedIds) {
      if (localOfflineIdSet.has(id) || seen.has(id)) continue;
      const t = trackById.get(id);
      if (t) {
        seen.add(id);
        out.push(t);
      }
    }
    return out;
  }, [state.cloudDownloadedIds, localOfflineIdSet, trackById]);

  const offlineGenresPresent = useMemo<MusicGenre[]>(() => {
    const set = new Set<MusicGenre>();
    for (const t of offlineTracks) set.add(t.genre);
    return allMusicGenres.filter((g) => set.has(g));
  }, [offlineTracks, allMusicGenres]);

  const filteredOfflineTracks = useMemo(() => {
    const base =
      offlineGenreFilter === 'All'
        ? offlineTracks
        : offlineTracks.filter((t) => t.genre === offlineGenreFilter);
    const q = offlineQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q)
    );
  }, [offlineTracks, offlineGenreFilter, offlineQuery]);

  const activeDownloadingTracks = useMemo(() => {
    return Object.entries(state.downloadingMap)
      .map(([id, pct]) => {
        const track = trackById.get(id);
        return track ? { track, pct } : null;
      })
      .filter((item): item is { track: MusicTrack; pct: number } => item !== null);
  }, [state.downloadingMap, trackById]);

  const recentTracks = useMemo(
    () => musicEngine.getRecentTracks(10),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.currentTrack?.id, state.isPlaying]
  );

  const downloadableFavorites = useMemo(() => {
    const out: MusicTrack[] = [];
    for (const id of state.favoriteIds) {
      if (downloadedIdSet.has(id)) continue;
      const t = trackById.get(id);
      if (t && !t.youtubeId) out.push(t);
    }
    return out;
  }, [state.favoriteIds, downloadedIdSet, trackById]);

  const quickDownloadSuggestions = useMemo(() => {
    const out: MusicTrack[] = [];
    const seen = new Set<string>();
    const pushIfReady = (t: MusicTrack | undefined) => {
      if (!t || t.youtubeId || downloadedIdSet.has(t.id) || seen.has(t.id)) return;
      seen.add(t.id);
      out.push(t);
    };
    for (const t of downloadableFavorites) {
      pushIfReady(t);
      if (out.length >= 8) return out;
    }
    for (const t of recentTracks) {
      pushIfReady(t);
      if (out.length >= 8) return out;
    }
    for (const t of MUSIC_CATALOG) {
      pushIfReady(t);
      if (out.length >= 8) return out;
    }
    return out;
  }, [downloadableFavorites, recentTracks, downloadedIdSet]);

  const favoriteTracks = useMemo(() => {
    const out: MusicTrack[] = [];
    for (const id of state.favoriteIds) {
      const t = trackById.get(id);
      if (t && (!state.offlineOnly || downloadedIdSet.has(t.id))) {
        out.push(t);
      }
    }
    return out;
  }, [state.favoriteIds, trackById, state.offlineOnly, downloadedIdSet]);

  const filteredFavorites = useMemo(() => {
    let list = favoriteTracks;
    if (favoritesGenreFilter !== 'All') {
      list = list.filter((t) => t.genre === favoritesGenreFilter);
    }
    const q = favoritesQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.genre.toLowerCase().includes(q)
      );
    }
    return list;
  }, [favoriteTracks, favoritesGenreFilter, favoritesQuery]);

  const totalFavoritesSeconds = useMemo(
    () => favoriteTracks.reduce((sum, t) => sum + (t.duration || 0), 0),
    [favoriteTracks]
  );
  const totalFavoritesMinutes = Math.round(totalFavoritesSeconds / 60);

  const favoriteGenres = useMemo(() => {
    const genres = new Set<MusicGenre>();
    favoriteTracks.forEach((t) => genres.add(t.genre));
    return Array.from(genres);
  }, [favoriteTracks]);

  const undownloadedFavorites = useMemo(
    () => favoriteTracks.filter((t) => !downloadedIdSet.has(t.id)),
    [favoriteTracks, downloadedIdSet]
  );

  const savedMixTracks = useMemo(() => {
    if (savedGenreSet.size === 0 && savedArtistSet.size === 0) return [];
    return MUSIC_CATALOG.filter(
      (t) =>
        (savedGenreSet.has(t.genre) || trackMatchesAnyArtist(t.id, savedArtistSet)) &&
        (!state.offlineOnly || downloadedIdSet.has(t.id))
    );
  }, [savedGenreSet, savedArtistSet, state.offlineOnly, downloadedIdSet]);

  const detailedQueue = useMemo(
    () => musicEngine.getDetailedQueue(500),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.queueRevision, state.queueLength, state.queuePosition, state.currentTrack?.id, state.shuffle, state.genreFilter]
  );

  const genreSummaries = useMemo(() => {
    const map = new Map<
      MusicGenre,
      { genre: MusicGenre; count: number; coverTracks: MusicTrack[] }
    >();
    for (const g of allMusicGenres) {
      map.set(g, { genre: g, count: 0, coverTracks: [] });
    }
    for (const track of MUSIC_CATALOG) {
      if (state.offlineOnly && !downloadedIdSet.has(track.id)) continue;
      const entry = map.get(track.genre);
      if (!entry) continue;
      entry.count += 1;
      if (entry.coverTracks.length < 4) {
        entry.coverTracks.push(track);
      }
    }
    return Array.from(map.values());
  }, [allMusicGenres, state.offlineOnly, downloadedIdSet]);

  const filteredBrowseTracks = useMemo(() => {
    const base =
      selectedGenre === 'All'
        ? MUSIC_CATALOG
        : MUSIC_CATALOG.filter((t) => t.genre === selectedGenre);
    const avail = state.offlineOnly
      ? base.filter((t) => downloadedIdSet.has(t.id))
      : base;
    const q = browseQuery.trim().toLowerCase();
    if (!q) return avail;
    return avail.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q)
    );
  }, [selectedGenre, browseQuery, state.offlineOnly, downloadedIdSet]);

  const artistProfiles = useMemo(() => getQualifiedArtistProfiles(), []);

  const visibleArtistProfiles = useMemo(() => {
    const q = artistQuery.trim().toLowerCase();
    const list = artistProfiles
      .map((profile) => {
        const usableTracks = state.offlineOnly
          ? profile.tracks.filter((t) => downloadedIdSet.has(t.id))
          : profile.tracks;
        const likedCount = usableTracks.reduce(
          (acc, t) => acc + (favoriteIdSet.has(t.id) ? 1 : 0),
          0
        );
        return { profile, usableTracks, likedCount };
      })
      .filter((item) => item.usableTracks.length > 0)
      .filter((item) => {
        if (!q) return true;
        return (
          item.profile.name.toLowerCase().includes(q) ||
          item.profile.genres.some((g) => g.toLowerCase().includes(q)) ||
          item.usableTracks.some((t) => t.title.toLowerCase().includes(q))
        );
      });

    list.sort((a, b) => {
      if (artistSort === 'liked') {
        if (b.likedCount !== a.likedCount) return b.likedCount - a.likedCount;
        if (b.profile.trackCount !== a.profile.trackCount) {
          return b.profile.trackCount - a.profile.trackCount;
        }
      } else if (artistSort === 'name') {
        return a.profile.name.localeCompare(b.profile.name);
      } else {
        if (b.profile.trackCount !== a.profile.trackCount) {
          return b.profile.trackCount - a.profile.trackCount;
        }
      }
      return a.profile.name.localeCompare(b.profile.name);
    });
    return list;
  }, [artistProfiles, artistQuery, artistSort, favoriteIdSet, state.offlineOnly, downloadedIdSet]);

  const selectedArtistProfile = useMemo<ArtistProfile | null>(() => {
    if (!selectedArtistKey) return null;
    return getArtistProfileByKey(selectedArtistKey);
  }, [selectedArtistKey]);

  const savedArtistProfiles = useMemo<ArtistProfile[]>(() => {
    return state.savedArtists
      .map((k) => getArtistProfileByKey(k))
      .filter((p): p is ArtistProfile => Boolean(p));
  }, [state.savedArtists]);

  const savedGenreSummaries = useMemo(
    () => genreSummaries.filter((g) => savedGenreSet.has(g.genre)),
    [genreSummaries, savedGenreSet]
  );

  const hasSavedPlaylists =
    savedArtistProfiles.length > 0 || savedGenreSummaries.length > 0;

  // Active stage track (Now Playing or sensible fallback track so deck is always alive)
  const stageTrack =
    state.currentTrack ??
    detailedQueue.upcoming[0]?.track ??
    recentTracks[0] ??
    MUSIC_CATALOG[0] ??
    null;

  const isPreviewForStage = Boolean(
    stageTrack &&
      state.previewTrack?.id === stageTrack.id &&
      (state.previewPlaying || state.previewLoading)
  );
  const isStageFav = stageTrack ? favoriteIdSet.has(stageTrack.id) : false;
  const isStageOffline = stageTrack ? downloadedIdSet.has(stageTrack.id) : false;
  const stageDownloadPct = stageTrack ? state.downloadingMap[stageTrack.id] : undefined;
  const isStageDownloading = stageDownloadPct !== undefined;
  const stageCoverUrl = stageTrack
    ? (void coverVersion, getCachedTrackCoverUrl(stageTrack.id) ?? stageTrack.artworkUrl ?? null)
    : null;
  const stageArtistProfile = stageTrack
    ? getPrimaryArtistProfileForTrack(stageTrack)
    : null;
  const stageArtistSaved = stageArtistProfile
    ? savedArtistSet.has(stageArtistProfile.key)
    : false;
  const stageGenreSaved = stageTrack ? savedGenreSet.has(stageTrack.genre) : false;

  useEffect(() => {
    if (!stageTrack) return;
    setFailedCoverUrl(null);
    if (!stageTrack.artworkUrl && !getCachedTrackCoverUrl(stageTrack.id)) {
      void ensureTrackCover(stageTrack.id);
    }
  }, [stageTrack?.id]);

  // Transport math
  const effectiveDuration =
    state.currentTrack && state.duration > 0
      ? state.duration
      : stageTrack?.duration ?? 0;
  const effectiveTime = state.currentTrack
    ? Math.min(state.currentTime, effectiveDuration || state.currentTime)
    : 0;
  const remainingSec =
    effectiveDuration > 0 ? Math.max(0, effectiveDuration - effectiveTime) : 0;

  const openSongOptions = (track: MusicTrack, contextList: MusicTrack[] = []) => {
    setSheetContextTracks(contextList);
    setSheetTrack(track);
  };

  const cancelSongLongPress = () => {
    if (songLongPressTimerRef.current !== null) {
      window.clearTimeout(songLongPressTimerRef.current);
      songLongPressTimerRef.current = null;
    }
    songPressOriginRef.current = null;
  };

  const getSongLongPressProps = (track: MusicTrack, contextList: MusicTrack[] = []) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[data-action-btn="true"], input, a')) return;
      cancelSongLongPress();
      songPressOriginRef.current = { x: e.clientX, y: e.clientY };
      songLongPressTimerRef.current = window.setTimeout(() => {
        songLongPressTimerRef.current = null;
        songPressOriginRef.current = null;
        suppressClickUntilRef.current = Date.now() + 600;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(14);
        }
        openSongOptions(track, contextList);
      }, 420);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (songLongPressTimerRef.current === null || !songPressOriginRef.current) return;
      const dx = e.clientX - songPressOriginRef.current.x;
      const dy = e.clientY - songPressOriginRef.current.y;
      if (Math.hypot(dx, dy) > 10) {
        cancelSongLongPress();
      }
    },
    onPointerUp: cancelSongLongPress,
    onPointerCancel: cancelSongLongPress,
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('input')) return;
      e.preventDefault();
      openSongOptions(track, contextList);
    },
  });

  const handleOpenArtist = (artistKey: string) => {
    setSelectedArtistKey(artistKey);
    setNavTab('artists');
    setShowPreviewPage(false);
    setSheetTrack(null);
    requestAnimationFrame(() => {
      workspaceTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleOpenGenre = (genre: MusicGenre) => {
    setSelectedGenre(genre);
    setBrowseQuery('');
    setNavTab('browse');
    setShowPreviewPage(false);
    setSheetTrack(null);
    requestAnimationFrame(() => {
      workspaceTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleShareOffline = async (track: MusicTrack) => {
    if (sharingTrackId) return;
    setSharingTrackId(track.id);
    try {
      await shareOfflineTrackToFiles(track);
      showActionToast(`Shared offline file for "${track.title}"`);
    } finally {
      setSharingTrackId(null);
    }
  };

  const handlePlayNextTrack = (track: MusicTrack) => {
    const wasPlaying = Boolean(state.currentTrack);
    musicEngine.playNext(track);
    showActionToast(
      wasPlaying ? `Playing next (#1): ${track.title}` : `Now playing: ${track.title}`,
      'queue'
    );
  };

  const handleAddToQueueTrack = (track: MusicTrack) => {
    const wasPlaying = Boolean(state.currentTrack);
    musicEngine.addToQueue(track);
    const pos = wasPlaying
      ? musicEngine.getDetailedQueue(500).upcoming.findIndex((u) => u.track.id === track.id) + 1
      : 0;
    showActionToast(
      wasPlaying
        ? pos > 0
          ? `Added to Up Next (#${pos}): ${track.title}`
          : `Added to queue: ${track.title}`
        : `Now playing: ${track.title}`,
      'queue'
    );
  };

  const handlePlayFromContext = (track: MusicTrack, contextList: MusicTrack[]) => {
    if (state.currentTrack?.id === track.id) {
      musicEngine.togglePlayPause();
      return;
    }
    const listToPlay =
      contextList.some((t) => t.id === track.id) ? contextList : [track];
    musicEngine.playTrackList(listToPlay, {
      shuffle: false,
      startTrackId: track.id,
      filter: selectedGenre === 'All' ? 'All' : selectedGenre,
    });
  };

  const handleDownloadBatchOffline = async (tracks: MusicTrack[], label?: string) => {
    const ready = tracks.filter((t) => !t.youtubeId && !downloadedIdSet.has(t.id));
    if (ready.length === 0 || batchDownloading) return;
    setBatchDownloading(true);
    showActionToast(
      label ?? `Downloading ${ready.length} ${ready.length === 1 ? 'song' : 'songs'} offline...`,
      'offline'
    );
    try {
      const savedCount = await musicEngine.downloadTracks(ready);
      if (savedCount > 0) {
        showActionToast(
          `Saved ${savedCount} ${savedCount === 1 ? 'song' : 'songs'} for zero-data offline playback`,
          'offline'
        );
      }
    } finally {
      setBatchDownloading(false);
    }
  };

  const renderTrackRow = (
    track: MusicTrack,
    index: number,
    contextList: MusicTrack[],
    options?: { showGenre?: boolean; showFileSize?: boolean; showShare?: boolean }
  ) => {
    const isCurrent = state.currentTrack?.id === track.id;
    const isPlayingRow = isCurrent && state.isPlaying;
    const isLoadingRow = isCurrent && state.isLoading;
    const isFav = favoriteIdSet.has(track.id);
    const isOffline = downloadedIdSet.has(track.id);
    const offlineSize = state.downloadedSizes[track.id];
    const dlPct = state.downloadingMap[track.id];
    const isDownloadingRow = dlPct !== undefined;
    const artistProfile = getPrimaryArtistProfileForTrack(track);

    return (
      <div
        key={`${track.id}-${index}`}
        {...getSongLongPressProps(track, contextList)}
        className={`relative flex select-none items-center gap-3 px-3 sm:px-5 py-2.5 min-h-[74px] transition-colors ${
          isCurrent
            ? 'bg-[#e7f0ea] dark:bg-[#1e2d24]'
            : 'hover:bg-[#f2ede2] dark:hover:bg-[#1d231f]'
        }`}
      >
        {/* Main clickable area: index + cover + title + clean artist */}
        <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
          <button
            type="button"
            onPointerDown={() => {
              if (isOffline) musicEngine.warmOfflineTrack(track.id);
            }}
            onClick={(e) => {
              if (Date.now() < suppressClickUntilRef.current) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
              handlePlayFromContext(track, contextList);
            }}
            aria-label={isPlayingRow ? `Pause ${track.title}` : `Play ${track.title}`}
            className={`relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-black/10 dark:ring-white/10 cursor-pointer group ${
              isCurrent ? 'ring-2 ring-[#1a3b2b] dark:ring-[#b8cfc0]' : ''
            }`}
          >
            <SongCoverThumb track={track} className="h-12 w-12 rounded-xl" />
            <span
              className={`absolute inset-0 flex items-center justify-center transition-opacity ${
                isCurrent || isLoadingRow
                  ? 'bg-black/50 text-white opacity-100'
                  : 'bg-black/45 text-white opacity-0 group-hover:opacity-100'
              }`}
            >
              {isLoadingRow ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isPlayingRow ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="h-5 w-5 fill-current translate-x-[0.5px]" />
              )}
            </span>
          </button>

          <div className="min-w-0 flex-1 space-y-0.5">
            <button
              type="button"
              onPointerDown={() => {
                if (isOffline) musicEngine.warmOfflineTrack(track.id);
              }}
              onClick={(e) => {
                if (Date.now() < suppressClickUntilRef.current) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                handlePlayFromContext(track, contextList);
              }}
              className={`block w-full truncate text-left font-magazine text-[16px] sm:text-[18px] font-extrabold tracking-[-0.025em] leading-snug cursor-pointer ${
                isCurrent
                  ? 'text-[#143324] dark:text-[#d2e7da]'
                  : 'text-[#121614] dark:text-[#f0ede6]'
              }`}
            >
              {track.title}
            </button>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm sm:text-[15px] text-[#566058] dark:text-[#9ea7a0]">
              {artistProfile ? (
                <button
                  type="button"
                  onClick={(e) => {
                    if (Date.now() < suppressClickUntilRef.current) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    handleOpenArtist(artistProfile.key);
                  }}
                  className="truncate font-medium text-[#3c4640] hover:text-[#1a3b2b] hover:underline dark:text-[#c0c8c2] dark:hover:text-[#d7ebe0] cursor-pointer"
                >
                  {track.artist}
                </button>
              ) : (
                <span className="truncate font-medium text-[#3c4640] dark:text-[#c0c8c2]">
                  {track.artist}
                </span>
              )}

              {options?.showGenre && (
                <>
                  <span aria-hidden="true" className="text-[#939c95] dark:text-[#667069]">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      if (Date.now() < suppressClickUntilRef.current) {
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                      }
                      handleOpenGenre(track.genre);
                    }}
                    className="truncate text-sm text-[#5e6860] hover:text-[#1a3b2b] hover:underline dark:text-[#8e9891] dark:hover:text-[#b8cfc0] cursor-pointer"
                  >
                    {track.genre}
                  </button>
                </>
              )}

              {isOffline && (
                <>
                  <span aria-hidden="true" className="text-[#939c95] dark:text-[#667069]">
                    ·
                  </span>
                  <span className="text-sm font-semibold text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                    Offline{options?.showFileSize && offlineSize ? ` (${formatBytes(offlineSize)})` : ''}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Accessible direct action bar */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {typeof track.duration === 'number' && track.duration > 0 && (
            <span className="hidden md:inline-block w-12 text-right text-sm font-medium text-[#646e66] dark:text-[#8f9992] tabular-nums">
              {formatClock(track.duration)}
            </span>
          )}

          {options?.showShare && isOffline && !track.youtubeId && (
            <button
              type="button"
              data-action-btn="true"
              disabled={sharingTrackId === track.id}
              onClick={() => void handleShareOffline(track)}
              aria-label={`Save or share ${track.title} audio file`}
              title="Share / Save Audio File"
              className="hidden sm:flex h-11 w-11 items-center justify-center rounded-xl text-[#1a3b2b] hover:bg-[#e5dfd3] disabled:opacity-60 dark:text-[#b8cfc0] dark:hover:bg-[#272f2a] cursor-pointer transition-colors"
            >
              {sharingTrackId === track.id ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Share className="h-5 w-5" strokeWidth={2.15} />
              )}
            </button>
          )}

          {!track.youtubeId && (
            <button
              type="button"
              data-action-btn="true"
              disabled={isDownloadingRow}
              onClick={() => {
                if (isOffline) {
                  void musicEngine.removeDownload(track.id);
                  showActionToast(`Removed offline copy: ${track.title}`);
                } else {
                  void musicEngine.downloadTrack(track);
                  showActionToast(`Downloading "${track.title}" for offline playback`, 'offline');
                }
              }}
              aria-label={
                isOffline
                  ? `Remove offline copy of ${track.title}`
                  : `Download ${track.title} for offline playback`
              }
              title={
                isDownloadingRow
                  ? 'Downloading offline...'
                  : isOffline
                  ? 'Saved offline — click to remove'
                  : 'Download Offline'
              }
              className={`flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-xl px-2 cursor-pointer transition-colors tabular-nums ${
                isDownloadingRow
                  ? 'text-[#1a3b2b] bg-[#e5efe8] dark:text-[#d2e7da] dark:bg-[#213328]'
                  : isOffline
                  ? 'text-[#1a3b2b] bg-[#e5efe8] hover:bg-[#f2dede] hover:text-[#7c2828] dark:text-[#b8cfc0] dark:bg-[#213328] dark:hover:bg-[#332020] dark:hover:text-[#efb8b8]'
                  : 'text-[#4c564f] hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:text-[#a2aba4] dark:hover:bg-[#272f2a] dark:hover:text-[#d2e7da]'
              }`}
            >
              {isDownloadingRow ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.25} />
                  {dlPct >= 0 && <span className="text-xs font-bold">{dlPct}%</span>}
                </>
              ) : isOffline ? (
                <Check className="h-5 w-5" strokeWidth={2.4} />
              ) : (
                <Download className="h-5 w-5" strokeWidth={2.15} />
              )}
            </button>
          )}

          <button
            type="button"
            data-action-btn="true"
            onClick={() => {
              const wasFav = isFav;
              musicEngine.toggleFavorite(track.id);
              showActionToast(
                wasFav ? `Removed "${track.title}" from Favorites` : `Added "${track.title}" to Favorites`,
                wasFav ? undefined : 'favorites'
              );
            }}
            aria-label={isFav ? `Remove ${track.title} from favorites` : `Favorite ${track.title}`}
            aria-pressed={isFav}
            title={isFav ? 'Liked' : 'Add to Favorites'}
            className={`flex h-11 w-11 items-center justify-center rounded-xl cursor-pointer transition-colors ${
              isFav
                ? 'text-[#7c2939] bg-[#f4e4e7] dark:text-[#eab7c0] dark:bg-[#332025]'
                : 'text-[#5b655e] hover:bg-[#e5dfd3] hover:text-[#7c2939] dark:text-[#9ea7a0] dark:hover:bg-[#272f2a] dark:hover:text-[#eab7c0]'
            }`}
          >
            <Heart className={`h-5 w-5 ${isFav ? 'fill-current' : ''}`} strokeWidth={2.15} />
          </button>
        </div>
      </div>
    );
  };

  if (showPreviewPage) {
    return (
      <section className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
        <MusicPreviewPage
          initialTrack={previewInitialTrack ?? stageTrack}
          onBack={() => setShowPreviewPage(false)}
          onPlayFullOffline={() => {
            setShowPreviewPage(false);
          }}
        />
      </section>
    );
  }

  return (
    <section
      aria-label="Music streaming player"
      className="mx-auto max-w-[1380px] px-4 pt-5 pb-32 sm:px-6 lg:px-8 sm:pt-7 space-y-6"
    >
      {/* Top Easy Streaming Navigation Bar */}
      <header className="flex flex-col gap-5 border-b border-[#ded7c8] pb-5 dark:border-[#272e29]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <h1 className="font-magazine text-[48px] sm:text-[64px] font-extrabold leading-[0.95] tracking-[-0.04em] text-[#121614] dark:text-[#f2efe9]">
              Music
            </h1>
            <p className="text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
              {MUSIC_CATALOG.length} songs · {allMusicGenres.length} genres
              {state.downloadedIds.length > 0 &&
                ` · ${state.downloadedIds.length} offline (${formatBytes(state.offlineBytes)})`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => musicEngine.setOfflineOnly(!state.offlineOnly)}
            aria-pressed={state.offlineOnly}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-[15px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors self-end ${
              state.offlineOnly
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#cfc8b9] bg-[#f4f0e6] text-[#353e38] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#1c221e] dark:text-[#cfd5d0] dark:hover:bg-[#252d28]'
            }`}
          >
            <WifiOff className="h-4 w-4" strokeWidth={2.3} />
            <span>{state.offlineOnly ? 'Offline Only: On' : 'Offline Only'}</span>
          </button>
        </div>

        {/* Big Accessible Primary Navigation Tabs (Stacked Rows) */}
        <nav
          aria-label="Music navigation"
          className="flex flex-col gap-2"
        >
          {/* Top tier: Home · Browse · Artists */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'home', label: 'Home', icon: Home },
                { id: 'browse', label: 'Browse', icon: Search },
                { id: 'artists', label: `Artists (${artistProfiles.length})`, icon: UserRound },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = navTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setNavTab(item.id);
                    if (item.id !== 'artists') setSelectedArtistKey(null);
                    requestAnimationFrame(() => {
                      workspaceTopRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      });
                    });
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex min-h-[46px] items-center gap-2.5 rounded-xl px-4 sm:px-5 py-2.5 text-base font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                    active
                      ? 'bg-[#1a3b2b] text-[#fcfbf8] shadow-sm dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'bg-[#f1ede3] text-[#353d37] hover:bg-[#e7e1d4] dark:bg-[#1b211d] dark:text-[#c7cec9] dark:hover:bg-[#252d28]'
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={2.2} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Middle tier: Offline · Library · Queue */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'offline', label: `Offline (${offlineTracks.length})`, icon: HardDrive },
                { id: 'library', label: 'Library', icon: Library },
                {
                  id: 'queue',
                  label: `Queue (${detailedQueue.totalUpcoming})`,
                  icon: ListMusic,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = navTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setNavTab(item.id);
                    setSelectedArtistKey(null);
                    requestAnimationFrame(() => {
                      workspaceTopRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      });
                    });
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex min-h-[46px] items-center gap-2.5 rounded-xl px-4 sm:px-5 py-2.5 text-base font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                    active
                      ? 'bg-[#1a3b2b] text-[#fcfbf8] shadow-sm dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'bg-[#f1ede3] text-[#353d37] hover:bg-[#e7e1d4] dark:bg-[#1b211d] dark:text-[#c7cec9] dark:hover:bg-[#252d28]'
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={2.2} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Bottom tier: Favorites alone on its own line */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => {
                setNavTab('favorites');
                setSelectedArtistKey(null);
                requestAnimationFrame(() => {
                  workspaceTopRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  });
                });
              }}
              aria-current={navTab === 'favorites' ? 'page' : undefined}
              className={`inline-flex min-h-[46px] items-center gap-2.5 rounded-xl px-4 sm:px-5 py-2.5 text-base font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                navTab === 'favorites'
                  ? 'bg-[#1a3b2b] text-[#fcfbf8] shadow-sm dark:bg-[#b8cfc0] dark:text-[#141f19]'
                  : 'bg-[#f1ede3] text-[#353d37] hover:bg-[#e7e1d4] dark:bg-[#1b211d] dark:text-[#c7cec9] dark:hover:bg-[#252d28]'
              }`}
            >
              <Heart className="h-5 w-5" strokeWidth={2.2} />
              <span>{`Favorites (${favoriteTracks.length})`}</span>
            </button>
          </div>
        </nav>
      </header>

      {/* Non-blocking Live Queue / Action Confirmation Banner */}
      {toastNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#8fae9a] bg-[#e5efe8] px-4 py-3 text-base font-semibold text-[#153525] dark:border-[#3c5746] dark:bg-[#1d2e24] dark:text-[#d5eadc]"
        >
          <span>{toastNotice.text}</span>
          {toastNotice.actionTab && navTab !== toastNotice.actionTab && (
            <button
              type="button"
              onClick={() => {
                setNavTab(toastNotice.actionTab!);
                setToastNotice(null);
              }}
              className="rounded-lg bg-[#1a3b2b] px-3.5 py-1.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
            >
              {toastNotice.actionTab === 'offline' ? 'Open Offline' : 'Open Queue'}
            </button>
          )}
        </div>
      )}

      {/* Main Two-Column Streaming Layout: Sticky Left Player Deck + Right Discovery/Workspace */}
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-[400px_1fr] xl:grid-cols-[430px_1fr] lg:items-start">
        {/* LEFT COLUMN: MODERN NOW PLAYING PLAYER DECK */}
        <aside className="lg:sticky lg:top-6 rounded-3xl border border-[#d6cfc0] bg-[#f7f3eb] p-5 sm:p-6 shadow-[0_12px_32px_rgba(18,22,20,0.06)] dark:border-[#2a312c] dark:bg-[#181d1a] dark:shadow-[0_14px_36px_rgba(0,0,0,0.35)] space-y-5">
          {stageTrack ? (
            <>
              {/* Artwork + Clean Song Title & Clean Artist Name (Long-press for song options) */}
              <div
                {...getSongLongPressProps(stageTrack)}
                className="space-y-5 select-none"
              >
                <div className="mx-auto w-full max-w-[300px] sm:max-w-[320px]">
                  <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-[#e7e0d2] shadow-[0_16px_38px_rgba(18,22,20,0.16)] ring-1 ring-black/10 dark:bg-[#222925] dark:ring-white/10">
                    {stageCoverUrl && failedCoverUrl !== stageCoverUrl ? (
                      <img
                        src={stageCoverUrl}
                        alt={`${stageTrack.title} album cover`}
                        onError={() => setFailedCoverUrl(stageCoverUrl)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#7d796f] dark:text-[#869089]">
                        <Music className="h-20 w-20" strokeWidth={1.6} />
                      </div>
                    )}

                    {state.isLoading && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/35 backdrop-blur-[1px]">
                        <Loader2 className="h-10 w-10 animate-spin text-white" strokeWidth={2.2} />
                      </div>
                    )}
                  </div>
                </div>

                {/* Clean Song Title & Clean Artist Name (NO genre attached to artist name) */}
                <div className="space-y-1.5 text-center sm:text-left">
                  <h2 className="font-magazine text-[26px] sm:text-[34px] font-extrabold tracking-[-0.035em] text-[#121614] dark:text-[#f5f2eb] leading-[1.06]">
                    {stageTrack.title}
                  </h2>

                  {stageArtistProfile ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        if (Date.now() < suppressClickUntilRef.current) {
                          e.preventDefault();
                          e.stopPropagation();
                          return;
                        }
                        handleOpenArtist(stageArtistProfile.key);
                      }}
                      className="inline-block text-lg sm:text-xl font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                    >
                      {stageTrack.artist}
                    </button>
                  ) : (
                    <p className="text-lg sm:text-xl font-semibold text-[#3f4a43] dark:text-[#c7d0ca]">
                      {stageTrack.artist}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 pt-0.5 text-sm font-medium text-[#606a62] dark:text-[#96a099]">
                    <button
                      type="button"
                      onClick={(e) => {
                        if (Date.now() < suppressClickUntilRef.current) {
                          e.preventDefault();
                          e.stopPropagation();
                          return;
                        }
                        handleOpenGenre(stageTrack.genre);
                      }}
                      className="hover:text-[#1a3b2b] hover:underline dark:hover:text-[#b8cfc0] cursor-pointer"
                    >
                      {stageTrack.genre}
                    </button>
                    {state.isPlayingOffline && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#1a3b2b] dark:text-[#b8cfc0]">
                          Playing offline (0 data)
                        </span>
                      </>
                    )}
                    {state.isBackgroundDucked && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Balanced under audiobook</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Interactive Progress Scrubber */}
              <div className="space-y-2">
                <input
                  type="range"
                  aria-label="Seek song position"
                  min={0}
                  max={effectiveDuration > 0 ? effectiveDuration : 1}
                  step={0.5}
                  value={
                    effectiveDuration > 0
                      ? Math.min(effectiveTime, effectiveDuration)
                      : 0
                  }
                  disabled={!state.currentTrack || effectiveDuration <= 0}
                  onChange={(e) => musicEngine.seek(Number(e.target.value))}
                  className="h-2.5 w-full cursor-pointer appearance-none rounded-full bg-[#dad3c4] accent-[#1a3b2b] disabled:opacity-45 dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
                />
                <div className="flex items-center justify-between text-sm font-semibold text-[#5a645d] dark:text-[#98a29b] tabular-nums">
                  <span>{formatClock(effectiveTime)}</span>
                  <span>
                    {effectiveDuration > 0 ? `-${formatClock(remainingSec)}` : '--:--'}
                  </span>
                </div>
              </div>

              {/* Primary Modern Streaming Transport Controls */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => musicEngine.toggleShuffle()}
                  aria-label={state.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'}
                  aria-pressed={state.shuffle}
                  title={state.shuffle ? 'Shuffle: On' : 'Shuffle: Off'}
                  className={`flex h-12 w-12 items-center justify-center rounded-2xl cursor-pointer transition-colors ${
                    state.shuffle
                      ? 'bg-[#dde8e0] text-[#143324] dark:bg-[#26382d] dark:text-[#cbe2d4]'
                      : 'text-[#556058] hover:bg-[#eae3d4] dark:text-[#9aa49d] dark:hover:bg-[#242c27]'
                  }`}
                >
                  <Shuffle className="h-5 w-5" strokeWidth={2.3} />
                </button>

                <button
                  type="button"
                  onClick={() => musicEngine.previous()}
                  aria-label="Previous song"
                  title="Previous song"
                  className="flex h-13 w-13 items-center justify-center rounded-2xl text-[#121614] hover:bg-[#eae3d4] dark:text-[#f0ede6] dark:hover:bg-[#242c27] cursor-pointer transition-colors"
                >
                  <SkipBack className="h-7 w-7 fill-current" strokeWidth={1.8} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (state.currentTrack) {
                      musicEngine.togglePlayPause();
                    } else if (stageTrack) {
                      musicEngine.playTrack(stageTrack);
                    }
                  }}
                  aria-label={
                    state.isLoading
                      ? 'Loading song'
                      : state.isPlaying
                      ? 'Pause'
                      : 'Play'
                  }
                  className="flex h-16 w-16 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] shadow-[0_10px_24px_rgba(26,59,43,0.28)] hover:bg-[#132c20] active:scale-[0.97] dark:bg-[#b8cfc0] dark:text-[#121d17] dark:shadow-[0_10px_24px_rgba(0,0,0,0.4)] dark:hover:bg-[#a6c2af] cursor-pointer transition-all"
                >
                  {state.isLoading ? (
                    <Loader2 className="h-7 w-7 animate-spin" strokeWidth={2.4} />
                  ) : state.isPlaying ? (
                    <Pause className="h-7 w-7 fill-current" strokeWidth={2.2} />
                  ) : (
                    <Play className="h-7 w-7 fill-current translate-x-[1.5px]" strokeWidth={2.2} />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => musicEngine.next()}
                  aria-label="Next song"
                  title="Next song"
                  className="flex h-13 w-13 items-center justify-center rounded-2xl text-[#121614] hover:bg-[#eae3d4] dark:text-[#f0ede6] dark:hover:bg-[#242c27] cursor-pointer transition-colors"
                >
                  <SkipForward className="h-7 w-7 fill-current" strokeWidth={1.8} />
                </button>

                <button
                  type="button"
                  onClick={() => musicEngine.cycleRepeat()}
                  aria-label={`Repeat mode: ${state.repeat}`}
                  title={
                    state.repeat === 'one'
                      ? 'Repeat One'
                      : state.repeat === 'all'
                      ? 'Repeat All'
                      : 'Repeat Off'
                  }
                  className={`relative flex h-12 w-12 items-center justify-center rounded-2xl cursor-pointer transition-colors ${
                    state.repeat !== 'off'
                      ? 'bg-[#dde8e0] text-[#143324] dark:bg-[#26382d] dark:text-[#cbe2d4]'
                      : 'text-[#556058] hover:bg-[#eae3d4] dark:text-[#9aa49d] dark:hover:bg-[#242c27]'
                  }`}
                >
                  {state.repeat === 'one' ? (
                    <Repeat1 className="h-5 w-5" strokeWidth={2.3} />
                  ) : (
                    <Repeat className="h-5 w-5" strokeWidth={2.3} />
                  )}
                </button>
              </div>

              {/* Volume Control */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => musicEngine.setVolume(state.volume > 0 ? 0 : 0.7)}
                  aria-label={state.volume === 0 ? 'Unmute music' : 'Mute music'}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#4c564f] hover:bg-[#eae3d4] dark:text-[#a2aba4] dark:hover:bg-[#242c27] cursor-pointer"
                >
                  {state.volume === 0 ? (
                    <VolumeX className="h-5 w-5" strokeWidth={2.2} />
                  ) : (
                    <Volume2 className="h-5 w-5" strokeWidth={2.2} />
                  )}
                </button>
                <input
                  type="range"
                  aria-label="Music volume"
                  min={0}
                  max={1}
                  step={0.01}
                  value={state.volume}
                  onChange={(e) => musicEngine.setVolume(Number(e.target.value))}
                  className="h-2 flex-1 cursor-pointer appearance-none rounded-full bg-[#dad3c4] accent-[#1a3b2b] dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
                />
                <span className="w-11 text-right text-sm font-semibold text-[#5a645d] dark:text-[#98a29b] tabular-nums">
                  {Math.round(state.volume * 100)}%
                </span>
              </div>

              {state.error && (
                <p
                  role="alert"
                  className="rounded-2xl border border-[#d6b3b3] bg-[#f9eded] px-4 py-3 text-sm font-medium text-[#7c2828] dark:border-[#5b3434] dark:bg-[#2c1c1c] dark:text-[#efb8b8]"
                >
                  {state.error}
                </p>
              )}

              {/* Quick Actions for Current Track */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const wasFav = isStageFav;
                    musicEngine.toggleFavorite(stageTrack.id);
                    showActionToast(
                      wasFav
                        ? `Removed "${stageTrack.title}" from Favorites`
                        : `Added "${stageTrack.title}" to Favorites`,
                      wasFav ? undefined : 'favorites'
                    );
                  }}
                  aria-pressed={isStageFav}
                  className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-[15px] font-semibold cursor-pointer transition-colors ${
                    isStageFav
                      ? 'border-[#b98d96] bg-[#f4e4e7] text-[#6d2c3a] dark:border-[#6a414a] dark:bg-[#332025] dark:text-[#eab7c0]'
                      : 'border-[#d2cbbd] bg-[#fcfbf8] text-[#2b342e] hover:bg-[#efeae0] dark:border-[#323a34] dark:bg-[#202622] dark:text-[#d5dbd7] dark:hover:bg-[#28302b]'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${isStageFav ? 'fill-current' : ''}`} />
                  <span>{isStageFav ? 'Liked' : 'Like'}</span>
                </button>

                <button
                  type="button"
                  disabled={isStageDownloading}
                  onClick={() => {
                    if (isStageOffline) {
                      void musicEngine.removeDownload(stageTrack.id);
                      showActionToast(`Removed offline copy: ${stageTrack.title}`);
                    } else {
                      void musicEngine.downloadTrack(stageTrack);
                      showActionToast(`Downloading "${stageTrack.title}" offline`);
                    }
                  }}
                  className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-[15px] font-semibold cursor-pointer disabled:opacity-65 transition-colors tabular-nums ${
                    isStageOffline
                      ? 'border-[#8fae9a] bg-[#dce8df] text-[#153525] dark:border-[#3d5948] dark:bg-[#213328] dark:text-[#cfe6d7]'
                      : 'border-[#d2cbbd] bg-[#fcfbf8] text-[#2b342e] hover:bg-[#efeae0] dark:border-[#323a34] dark:bg-[#202622] dark:text-[#d5dbd7] dark:hover:bg-[#28302b]'
                  }`}
                >
                  {isStageDownloading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>
                        {stageDownloadPct >= 0 ? `${stageDownloadPct}%` : 'Saving...'}
                      </span>
                    </>
                  ) : isStageOffline ? (
                    <>
                      <Check className="h-4 w-4" strokeWidth={2.5} />
                      <span>Offline</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      <span>Download</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void musicEngine.togglePreview(stageTrack)}
                  aria-pressed={isPreviewForStage}
                  className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-[15px] font-semibold cursor-pointer transition-colors ${
                    isPreviewForStage
                      ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'border-[#d2cbbd] bg-[#fcfbf8] text-[#2b342e] hover:bg-[#efeae0] dark:border-[#323a34] dark:bg-[#202622] dark:text-[#d5dbd7] dark:hover:bg-[#28302b]'
                  }`}
                >
                  {state.previewTrack?.id === stageTrack.id && state.previewLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : state.previewTrack?.id === stageTrack.id && state.previewPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Headphones className="h-4 w-4" />
                  )}
                  <span>
                    {state.previewTrack?.id === stageTrack.id && state.previewPlaying
                      ? 'Pause Clip'
                      : '22s Preview'}
                  </span>
                </button>

                {isStageOffline ? (
                  <button
                    type="button"
                    disabled={sharingTrackId === stageTrack.id}
                    onClick={() => void handleShareOffline(stageTrack)}
                    className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border border-[#d2cbbd] bg-[#fcfbf8] px-3 py-2 text-[15px] font-semibold text-[#1a3b2b] hover:bg-[#e5eee8] disabled:opacity-60 dark:border-[#323a34] dark:bg-[#202622] dark:text-[#b8cfc0] dark:hover:bg-[#253129] cursor-pointer transition-colors"
                  >
                    {sharingTrackId === stageTrack.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Share className="h-4 w-4" />
                    )}
                    <span>Share File</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (stageArtistProfile) {
                        musicEngine.toggleSavedArtist(stageArtistProfile.key);
                        showActionToast(
                          stageArtistSaved
                            ? `Removed ${stageArtistProfile.name} from Saved Playlists`
                            : `Saved ${stageArtistProfile.name} to Saved Playlists`
                        );
                      } else {
                        musicEngine.toggleSavedGenre(stageTrack.genre);
                        showActionToast(
                          stageGenreSaved
                            ? `Removed ${stageTrack.genre} from Saved Playlists`
                            : `Saved ${stageTrack.genre} to Saved Playlists`
                        );
                      }
                    }}
                    className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-[15px] font-semibold cursor-pointer transition-colors ${
                      (stageArtistProfile ? stageArtistSaved : stageGenreSaved)
                        ? 'border-[#1a3b2b] bg-[#dce8df] text-[#153525] dark:border-[#b8cfc0] dark:bg-[#213328] dark:text-[#cfe6d7]'
                        : 'border-[#d2cbbd] bg-[#fcfbf8] text-[#2b342e] hover:bg-[#efeae0] dark:border-[#323a34] dark:bg-[#202622] dark:text-[#d5dbd7] dark:hover:bg-[#28302b]'
                    }`}
                  >
                    {(stageArtistProfile ? stageArtistSaved : stageGenreSaved) ? (
                      <Check className="h-4 w-4" strokeWidth={2.5} />
                    ) : (
                      <Plus className="h-4 w-4" strokeWidth={2.4} />
                    )}
                    <span className="truncate">
                      {stageArtistProfile
                        ? stageArtistSaved
                          ? 'Saved Artist'
                          : 'Save Artist'
                        : stageGenreSaved
                        ? 'Saved Genre'
                        : 'Save Genre'}
                    </span>
                  </button>
                )}
              </div>

              {/* Compact Live Up Next Preview in Deck */}
              <div className="border-t border-[#e2dbcc] pt-4 dark:border-[#28302b] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-magazine text-[24px] sm:text-[28px] font-extrabold leading-[1.05] tracking-[-0.032em] text-[#121614] dark:text-[#f2efe9]">
                    Up Next · {detailedQueue.totalUpcoming}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNavTab('queue')}
                    className="text-sm font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                  >
                    Manage Queue
                  </button>
                </div>

                {detailedQueue.upcoming.length === 0 ? (
                  <p className="text-sm text-[#6b756d] dark:text-[#88928b]">
                    End of queue — use Play Next or Add to Queue on any song.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {detailedQueue.upcoming.slice(0, 3).map(({ track, queueIndex }, idx) => (
                      <div
                        key={`deck-up-${queueIndex}-${track.id}`}
                        {...getSongLongPressProps(track)}
                        className="flex select-none items-center gap-2.5 rounded-xl bg-[#efeae0] px-2.5 py-2 dark:bg-[#212723]"
                      >
                        <span className="w-4 shrink-0 text-center text-xs font-bold tabular-nums text-[#69736b] dark:text-[#8c968f]">
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            if (Date.now() < suppressClickUntilRef.current) {
                              e.preventDefault();
                              e.stopPropagation();
                              return;
                            }
                            musicEngine.playQueueIndex(queueIndex);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                        >
                          <SongCoverThumb
                            track={track}
                            className="h-10 w-10 rounded-lg ring-1 ring-black/10 dark:ring-white/10"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-magazine text-sm font-extrabold tracking-[-0.022em] text-[#121614] dark:text-[#f0ede6]">
                              {track.title}
                            </p>
                            <p className="truncate text-xs font-medium text-[#5c665f] dark:text-[#9aa49d]">
                              {track.artist}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          data-action-btn="true"
                          onClick={() => musicEngine.removeFromQueue(queueIndex)}
                          aria-label={`Remove ${track.title} from queue`}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6a746c] hover:bg-[#e1dad0] hover:text-[#7c2828] dark:text-[#8e9891] dark:hover:bg-[#2b322d] dark:hover:text-[#efb8b8] cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </aside>

        {/* RIGHT COLUMN: STREAMING WORKSPACE */}
        <div ref={workspaceTopRef} className="min-w-0 space-y-8">
          {/* 1. HOME DISCOVERY VIEW */}
          {navTab === 'home' && (
            <div className="space-y-9">
              {/* Hero Quick-Launch Mix Banner */}
              <div className="rounded-3xl border border-[#d6cfc0] bg-[#f4efe4] p-6 sm:p-7 dark:border-[#2a312c] dark:bg-[#191f1b] flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#121614] dark:text-[#f4f1ea]">
                    Listen Your Way
                  </h2>
                  <p className="text-base text-[#545e57] dark:text-[#a2aba4]">
                    Pick a genre, queue songs up next, or build a custom artist mix.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const pool = state.offlineOnly ? offlineTracks : MUSIC_CATALOG;
                      musicEngine.playTrackList(pool, { shuffle: false, filter: 'All' });
                    }}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#1a3b2b] px-5 py-2.5 text-base font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap"
                  >
                    <Play className="h-5 w-5 fill-current" />
                    <span>Play All</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => musicEngine.playShuffleMix(state.offlineOnly ? 'Offline' : 'All')}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl border border-[#c7c0b0] bg-[#fcfbf8] px-5 py-2.5 text-base font-semibold text-[#171c19] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#212824] dark:text-[#eae7e0] dark:hover:bg-[#2a332e] cursor-pointer whitespace-nowrap"
                  >
                    <Shuffle className="h-5 w-5" />
                    <span>Shuffle Mix</span>
                  </button>
                </div>
              </div>

              {/* Saved Playlists (Saved Artists & Genres playable in order or shuffle) */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <ListMusic className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
                    <div>
                      <h3 className="font-magazine text-xl sm:text-2xl font-extrabold tracking-[-0.025em] text-[#121614] dark:text-[#f0ede6]">
                        Saved Playlists
                      </h3>
                      <p className="text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                        {hasSavedPlaylists
                          ? `${savedArtistProfiles.length} ${savedArtistProfiles.length === 1 ? 'artist' : 'artists'} · ${savedGenreSummaries.length} ${savedGenreSummaries.length === 1 ? 'genre' : 'genres'} · ${savedMixTracks.length} songs`
                          : 'Save any artist or genre to play them here in order or shuffled'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLibraryTab('saved');
                      setNavTab('library');
                    }}
                    className="text-base font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                  >
                    Manage playlists →
                  </button>
                </div>

                {hasSavedPlaylists ? (
                  <div className="space-y-3.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={savedMixTracks.length === 0}
                        onClick={() => musicEngine.playSavedGenresMix(false)}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Play All In Order</span>
                      </button>
                      <button
                        type="button"
                        disabled={savedMixTracks.length === 0}
                        onClick={() => musicEngine.playSavedGenresMix(true)}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#f8f5ef] px-4 py-2 text-[15px] font-semibold text-[#171c19] hover:bg-[#eae3d4] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#1d231f] dark:text-[#eae7e0] cursor-pointer"
                      >
                        <Shuffle className="h-4 w-4" />
                        <span>Shuffle All</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {savedArtistProfiles.map((profile) => {
                        const usableTracks = state.offlineOnly
                          ? profile.tracks.filter((t) => downloadedIdSet.has(t.id))
                          : profile.tracks;
                        return (
                          <div
                            key={`home-saved-artist-${profile.key}`}
                            className="flex flex-col justify-between gap-3 rounded-2xl border border-[#ddd6c7] bg-[#f8f5ef] p-4 dark:border-[#29302b] dark:bg-[#181d1a]"
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenArtist(profile.key)}
                              className="flex items-center gap-3 text-left cursor-pointer group"
                            >
                              <SongCoverThumb
                                track={profile.tracks[0]}
                                className="h-12 w-12 shrink-0 rounded-xl ring-1 ring-black/10 dark:ring-white/10"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-magazine text-base font-extrabold tracking-[-0.025em] text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#f0ede6] dark:group-hover:text-[#b8cfc0]">
                                  {profile.name}
                                </p>
                                <p className="truncate text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                                  Artist playlist · {usableTracks.length}{' '}
                                  {usableTracks.length === 1 ? 'song' : 'songs'}
                                </p>
                              </div>
                            </button>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={usableTracks.length === 0}
                                onClick={() =>
                                  musicEngine.playArtistMix(profile.key, { shuffle: false })
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1a3b2b] px-3.5 py-1.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                              >
                                <Play className="h-4 w-4 fill-current" />
                                <span>Play</span>
                              </button>
                              <button
                                type="button"
                                disabled={usableTracks.length === 0}
                                onClick={() =>
                                  musicEngine.playArtistMix(profile.key, { shuffle: true })
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#ece7db] px-3.5 py-1.5 text-sm font-semibold text-[#232b26] hover:bg-[#e1dad0] disabled:opacity-45 dark:bg-[#232a25] dark:text-[#d5dbd7] cursor-pointer"
                              >
                                <Shuffle className="h-4 w-4" />
                                <span>Shuffle</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => musicEngine.toggleSavedArtist(profile.key)}
                                aria-label={`Remove ${profile.name} from Saved Playlists`}
                                title="Remove from Saved Playlists"
                                className="ml-auto flex h-10 w-10 items-center justify-center rounded-xl text-[#606a62] hover:bg-[#e6dfd2] hover:text-[#7c2828] dark:text-[#98a29b] dark:hover:bg-[#2a312c] dark:hover:text-[#efb8b8] cursor-pointer"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {savedGenreSummaries.map(({ genre, count, coverTracks }) => (
                        <div
                          key={`home-saved-genre-${genre}`}
                          className="flex flex-col justify-between gap-3 rounded-2xl border border-[#ddd6c7] bg-[#f8f5ef] p-4 dark:border-[#29302b] dark:bg-[#181d1a]"
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenGenre(genre)}
                            className="flex items-center gap-3 text-left cursor-pointer group"
                          >
                            {coverTracks[0] ? (
                              <SongCoverThumb
                                track={coverTracks[0]}
                                className="h-12 w-12 shrink-0 rounded-xl ring-1 ring-black/10 dark:ring-white/10"
                              />
                            ) : (
                              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#e6dfd1] text-[#667068] dark:bg-[#222925] dark:text-[#8e9891]">
                                <Music className="h-5 w-5" />
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-magazine text-base font-extrabold tracking-[-0.025em] text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#f0ede6] dark:group-hover:text-[#b8cfc0]">
                                {genre}
                              </p>
                              <p className="truncate text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                                Genre playlist · {count} {count === 1 ? 'song' : 'songs'}
                              </p>
                            </div>
                          </button>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={count === 0}
                              onClick={() =>
                                musicEngine.playTrackList(
                                  MUSIC_CATALOG.filter((t) => t.genre === genre),
                                  { shuffle: false, filter: genre }
                                )
                              }
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1a3b2b] px-3.5 py-1.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                            >
                              <Play className="h-4 w-4 fill-current" />
                              <span>Play</span>
                            </button>
                            <button
                              type="button"
                              disabled={count === 0}
                              onClick={() => musicEngine.playShuffleMix(genre)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#ece7db] px-3.5 py-1.5 text-sm font-semibold text-[#232b26] hover:bg-[#e1dad0] disabled:opacity-45 dark:bg-[#232a25] dark:text-[#d5dbd7] cursor-pointer"
                            >
                              <Shuffle className="h-4 w-4" />
                              <span>Shuffle</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => musicEngine.toggleSavedGenre(genre)}
                              aria-label={`Remove ${genre} from Saved Playlists`}
                              title="Remove from Saved Playlists"
                              className="ml-auto flex h-10 w-10 items-center justify-center rounded-xl text-[#606a62] hover:bg-[#e6dfd2] hover:text-[#7c2828] dark:text-[#98a29b] dark:hover:bg-[#2a312c] dark:hover:text-[#efb8b8] cursor-pointer"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-4 rounded-2xl border border-[#ddd6c7] bg-[#f8f5ef] p-5 sm:flex-row sm:items-center sm:justify-between dark:border-[#29302b] dark:bg-[#181d1a]">
                    <div className="space-y-1">
                      <p className="text-base font-bold text-[#121614] dark:text-[#f0ede6]">
                        No saved artists or genres yet
                      </p>
                      <p className="text-sm text-[#5c665f] dark:text-[#98a29b]">
                        Tap Save on any artist or genre and it appears right here as a playlist you can play in order or shuffle.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setNavTab('artists')}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                      >
                        <UserRound className="h-4 w-4" />
                        <span>Browse Artists</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLibraryTab('saved');
                          setNavTab('library');
                        }}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="h-4 w-4" />
                        <span>Pick Genres</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Offline Music Showcase Section on Home */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <HardDrive className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
                    <div>
                      <h3 className="font-display text-xl sm:text-2xl font-bold text-[#121614] dark:text-[#f0ede6]">
                        Offline Music
                      </h3>
                      <p className="text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                        {offlineTracks.length > 0
                          ? `${offlineTracks.length} downloaded · ${formatBytes(state.offlineBytes)} on device · Zero mobile data`
                          : 'Save songs onto your device to listen anywhere with zero data'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNavTab('offline')}
                    className="text-base font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                  >
                    {offlineTracks.length > 0 ? 'Manage offline →' : 'Open Offline →'}
                  </button>
                </div>

                {offlineTracks.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          musicEngine.playTrackList(offlineTracks, {
                            shuffle: false,
                            filter: 'Offline',
                          })
                        }
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Play Offline</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => musicEngine.playShuffleMix('Offline')}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#f8f5ef] px-4 py-2 text-[15px] font-semibold text-[#171c19] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#1d231f] dark:text-[#eae7e0] cursor-pointer"
                      >
                        <Shuffle className="h-4 w-4" />
                        <span>Shuffle Offline</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => musicEngine.setOfflineOnly(!state.offlineOnly)}
                        aria-pressed={state.offlineOnly}
                        className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-[15px] font-semibold cursor-pointer transition-colors ${
                          state.offlineOnly
                            ? 'border-[#1a3b2b] bg-[#dce8df] text-[#153525] dark:border-[#b8cfc0] dark:bg-[#213328] dark:text-[#cfe6d7]'
                            : 'border-[#c9c2b2] bg-[#f8f5ef] text-[#353d37] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#1d231f] dark:text-[#cfd5d0]'
                        }`}
                      >
                        <WifiOff className="h-4 w-4" />
                        <span>{state.offlineOnly ? 'Offline Only: On' : 'Offline Only'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {offlineTracks.slice(0, 4).map((track) => {
                        const isCurrent = state.currentTrack?.id === track.id;
                        const isPlayingHere = isCurrent && state.isPlaying;
                        const size = state.downloadedSizes[track.id];
                        return (
                          <div
                            key={`home-offline-${track.id}`}
                            {...getSongLongPressProps(track, offlineTracks)}
                            className={`flex select-none items-center gap-3 rounded-2xl border p-3 transition-colors ${
                              isCurrent
                                ? 'border-[#8fae9a] bg-[#e6efe9] dark:border-[#3f5948] dark:bg-[#1e2d24]'
                                : 'border-[#ddd6c7] bg-[#f8f5ef] hover:bg-[#efeae0] dark:border-[#29302b] dark:bg-[#181d1a] dark:hover:bg-[#202723]'
                            }`}
                          >
                            <button
                              type="button"
                              onPointerDown={() => musicEngine.warmOfflineTrack(track.id)}
                              onClick={(e) => {
                                if (Date.now() < suppressClickUntilRef.current) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  return;
                                }
                                handlePlayFromContext(track, offlineTracks);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                            >
                              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl ring-1 ring-black/10 dark:ring-white/10">
                                <SongCoverThumb track={track} className="h-14 w-14 rounded-xl" />
                                <span className="absolute inset-0 flex items-center justify-center bg-black/30 text-white">
                                  {isPlayingHere ? (
                                    <Pause className="h-5 w-5 fill-current" />
                                  ) : (
                                    <Play className="h-5 w-5 fill-current translate-x-[0.5px]" />
                                  )}
                                </span>
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-magazine text-base sm:text-[17px] font-extrabold tracking-[-0.025em] text-[#121614] dark:text-[#f0ede6]">
                                  {track.title}
                                </p>
                                <p className="truncate text-sm font-medium text-[#566058] dark:text-[#9ea7a0] tabular-nums">
                                  {track.artist}
                                  {size ? ` · ${formatBytes(size)}` : ' · Offline'}
                                </p>
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-4 rounded-2xl border border-[#ddd6c7] bg-[#f8f5ef] p-5 sm:flex-row sm:items-center sm:justify-between dark:border-[#29302b] dark:bg-[#181d1a]">
                    <div className="space-y-1">
                      <p className="text-base font-bold text-[#121614] dark:text-[#f0ede6]">
                        No offline music downloaded yet
                      </p>
                      <p className="text-sm text-[#5c665f] dark:text-[#98a29b]">
                        Download favorites or top songs right onto your device so they play instantly without signal.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={batchDownloading || quickDownloadSuggestions.length === 0}
                        onClick={() =>
                          void handleDownloadBatchOffline(
                            quickDownloadSuggestions.slice(0, 5),
                            'Saving 5 starter songs offline...'
                          )
                        }
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-55 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                      >
                        {batchDownloading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                        <span>{batchDownloading ? 'Saving...' : 'Save 5 Songs Offline'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setNavTab('offline')}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap"
                      >
                        <HardDrive className="h-4 w-4" />
                        <span>Browse Offline</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Genres Showcase Grid */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-[#121614] dark:text-[#f0ede6]">
                    Genres
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGenre('All');
                      setNavTab('browse');
                    }}
                    className="text-base font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                  >
                    Browse all songs
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                  {genreSummaries.map(({ genre, count, coverTracks }) => {
                    const isGenreSaved = savedGenreSet.has(genre);
                    return (
                      <div
                        key={genre}
                        className="flex flex-col justify-between gap-4 rounded-2xl border border-[#ddd6c7] bg-[#f8f5ef] p-4 transition-colors hover:border-[#bfb6a4] dark:border-[#29302b] dark:bg-[#181d1a] dark:hover:border-[#3c463f]"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenGenre(genre)}
                          className="flex items-start gap-3.5 text-left cursor-pointer group"
                        >
                          {coverTracks.length >= 4 ? (
                            <span className="grid h-16 w-16 shrink-0 grid-cols-2 grid-rows-2 overflow-hidden rounded-xl bg-[#e6dfd1] ring-1 ring-black/10 dark:bg-[#222925] dark:ring-white/10">
                              {coverTracks.slice(0, 4).map((t) => (
                                <SongCoverThumb
                                  key={t.id}
                                  track={t}
                                  className="h-full w-full rounded-none"
                                />
                              ))}
                            </span>
                          ) : coverTracks[0] ? (
                            <SongCoverThumb
                              track={coverTracks[0]}
                              className="h-16 w-16 shrink-0 rounded-xl ring-1 ring-black/10 dark:ring-white/10"
                            />
                          ) : (
                            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-[#e6dfd1] text-[#667068] dark:bg-[#222925] dark:text-[#8e9891]">
                              <Music className="h-7 w-7" />
                            </span>
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-lg font-bold text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#f0ede6] dark:group-hover:text-[#b8cfc0] leading-snug">
                              {genre}
                            </p>
                            <p className="text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                              {count} {count === 1 ? 'song' : 'songs'}
                            </p>
                          </div>
                        </button>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={count === 0}
                            onClick={() => musicEngine.playTrackList(MUSIC_CATALOG.filter((t) => t.genre === genre), { shuffle: false, filter: genre })}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1a3b2b] px-3.5 py-1.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                          >
                            <Play className="h-4 w-4 fill-current" />
                            <span>Play</span>
                          </button>
                          <button
                            type="button"
                            disabled={count === 0}
                            onClick={() => musicEngine.playShuffleMix(genre)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#ece7db] px-3.5 py-1.5 text-sm font-semibold text-[#232b26] hover:bg-[#e1dad0] disabled:opacity-45 dark:bg-[#232a25] dark:text-[#d5dbd7] dark:hover:bg-[#2c352f] cursor-pointer"
                          >
                            <Shuffle className="h-4 w-4" />
                            <span>Shuffle</span>
                          </button>
                          <button
                            type="button"
                            disabled={count === 0}
                            onClick={() => {
                              const genreTracks = MUSIC_CATALOG.filter((t) => t.genre === genre);
                              musicEngine.addManyToQueue(genreTracks);
                              showActionToast(`Added ${genreTracks.length} songs from ${genre} to queue`, 'queue');
                            }}
                            aria-label={`Add ${genre} songs to queue`}
                            title="Add Genre to Queue"
                            className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ece7db] text-[#232b26] hover:bg-[#e1dad0] disabled:opacity-45 dark:bg-[#232a25] dark:text-[#d5dbd7] dark:hover:bg-[#2c352f] cursor-pointer"
                          >
                            <ListPlus className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              musicEngine.toggleSavedGenre(genre);
                              showActionToast(
                                isGenreSaved
                                  ? `Removed ${genre} from Saved Playlists`
                                  : `Saved ${genre} to Saved Playlists`
                              );
                            }}
                            aria-pressed={isGenreSaved}
                            aria-label={isGenreSaved ? `Remove ${genre} from Saved Playlists` : `Save ${genre} to Playlists`}
                            title={isGenreSaved ? 'Saved Playlist' : 'Save to Playlists'}
                            className={`flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer ${
                              isGenreSaved
                                ? 'bg-[#dce8df] text-[#1a3b2b] dark:bg-[#233529] dark:text-[#b8cfc0]'
                                : 'bg-[#ece7db] text-[#232b26] hover:bg-[#e1dad0] dark:bg-[#232a25] dark:text-[#d5dbd7] dark:hover:bg-[#2c352f]'
                            }`}
                          >
                            {isGenreSaved ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Featured Artists */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-[#121614] dark:text-[#f0ede6]">
                    Featured Artists
                  </h3>
                  <button
                    type="button"
                    onClick={() => setNavTab('artists')}
                    className="text-base font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                  >
                    See all {artistProfiles.length} artists
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                  {artistProfiles.slice(0, 6).map((profile) => (
                    <div
                      key={profile.key}
                      className="flex items-center gap-3.5 rounded-2xl border border-[#ddd6c7] bg-[#f8f5ef] p-3.5 transition-colors hover:bg-[#f0ebe0] dark:border-[#29302b] dark:bg-[#181d1a] dark:hover:bg-[#202723]"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenArtist(profile.key)}
                        className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer"
                      >
                        <ArtistMosaicThumb
                          profile={profile}
                          trackById={trackById}
                          className="h-16 w-16 rounded-xl"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-lg font-bold text-[#121614] dark:text-[#f0ede6]">
                            {profile.name}
                          </p>
                          <p className="truncate text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                            {profile.trackCount} {profile.trackCount === 1 ? 'song' : 'songs'}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => musicEngine.playArtistMix(profile.key, { shuffle: false })}
                        aria-label={`Play ${profile.name}`}
                        title={`Play ${profile.name}`}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current translate-x-[0.5px]" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* 2. BROWSE & SEARCH VIEW */}
          {navTab === 'browse' && (
            <div className="space-y-5">
              {/* Search Box */}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-[#636c65] dark:text-[#8f9992]"
                  strokeWidth={2.2}
                />
                <input
                  type="search"
                  value={browseQuery}
                  onChange={(e) => setBrowseQuery(e.target.value)}
                  placeholder="Search songs, artists, or genres..."
                  aria-label="Search music catalog"
                  className="w-full min-h-[52px] rounded-2xl border border-[#cfc8b9] bg-[#f8f5ef] py-3 pr-12 pl-12 text-base font-medium text-[#121614] placeholder:text-[#747d76] focus:border-[#1a3b2b] focus:outline-none dark:border-[#343c36] dark:bg-[#181d1a] dark:text-[#f0ede6] dark:placeholder:text-[#7f8982] dark:focus:border-[#b8cfc0]"
                />
                {browseQuery && (
                  <button
                    type="button"
                    onClick={() => setBrowseQuery('')}
                    aria-label="Clear search"
                    className="absolute top-1/2 right-3 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-xl text-[#636c65] hover:bg-[#e7e0d2] dark:text-[#98a29b] dark:hover:bg-[#272f2a] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* Clean Horizontal Genre Selector */}
              <div
                role="tablist"
                aria-label="Filter by genre"
                className="flex items-center gap-2 overflow-x-auto pb-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedGenre === 'All'}
                  onClick={() => setSelectedGenre('All')}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-[15px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                    selectedGenre === 'All'
                      ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'bg-[#efeae0] text-[#353d37] hover:bg-[#e4ddd0] dark:bg-[#1d231f] dark:text-[#c7cec9] dark:hover:bg-[#262e29]'
                  }`}
                >
                  <span>All</span>
                  <span className="opacity-80">
                    {state.offlineOnly ? offlineTracks.length : MUSIC_CATALOG.length}
                  </span>
                </button>
                {genreSummaries.map(({ genre, count }) => {
                  const active = selectedGenre === genre;
                  return (
                    <button
                      key={genre}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedGenre(genre)}
                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-[15px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                        active
                          ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'bg-[#efeae0] text-[#353d37] hover:bg-[#e4ddd0] dark:bg-[#1d231f] dark:text-[#c7cec9] dark:hover:bg-[#262e29]'
                      }`}
                    >
                      <span>{genre}</span>
                      <span className="opacity-80">{count}</span>
                    </button>
                  );
                })}
              </div>

              {/* Action Bar for Filtered List */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ded7c8] bg-[#f4efe5] px-4 py-3.5 dark:border-[#2a312c] dark:bg-[#191f1b]">
                <div>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-[#121614] dark:text-[#f0ede6]">
                    {selectedGenre === 'All' ? 'All Songs' : selectedGenre}
                  </h2>
                  <p className="text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                    {filteredBrowseTracks.length}{' '}
                    {filteredBrowseTracks.length === 1 ? 'song' : 'songs'}
                    {browseQuery ? ` matching "${browseQuery.trim()}"` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={filteredBrowseTracks.length === 0}
                    onClick={() =>
                      musicEngine.playTrackList(filteredBrowseTracks, {
                        shuffle: false,
                        filter: selectedGenre === 'All' ? 'All' : selectedGenre,
                      })
                    }
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Play All</span>
                  </button>

                  <button
                    type="button"
                    disabled={filteredBrowseTracks.length === 0}
                    onClick={() =>
                      musicEngine.playTrackList(filteredBrowseTracks, {
                        shuffle: true,
                        filter: selectedGenre === 'All' ? 'All' : selectedGenre,
                      })
                    }
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] hover:bg-[#eae3d4] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] dark:hover:bg-[#2a332e] cursor-pointer whitespace-nowrap"
                  >
                    <Shuffle className="h-4 w-4" />
                    <span>Shuffle</span>
                  </button>

                  <button
                    type="button"
                    disabled={filteredBrowseTracks.length === 0}
                    onClick={() => {
                      musicEngine.addManyToQueue(filteredBrowseTracks);
                      showActionToast(
                        `Added ${filteredBrowseTracks.length} songs to queue`,
                        'queue'
                      );
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] hover:bg-[#eae3d4] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] dark:hover:bg-[#2a332e] cursor-pointer whitespace-nowrap"
                  >
                    <ListPlus className="h-4 w-4" />
                    <span>Add All to Queue</span>
                  </button>

                  {selectedGenre !== 'All' && (
                    <button
                      type="button"
                      onClick={() => {
                        const already = savedGenreSet.has(selectedGenre);
                        musicEngine.toggleSavedGenre(selectedGenre);
                        showActionToast(
                          already
                            ? `Removed ${selectedGenre} from Saved Playlists`
                            : `Saved ${selectedGenre} to Saved Playlists`
                        );
                      }}
                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-[15px] font-semibold cursor-pointer whitespace-nowrap ${
                        savedGenreSet.has(selectedGenre)
                          ? 'border-[#1a3b2b] bg-[#dce8df] text-[#153525] dark:border-[#b8cfc0] dark:bg-[#213328] dark:text-[#cfe6d7]'
                          : 'border-[#c9c2b2] bg-[#fcfbf8] text-[#171c19] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] dark:hover:bg-[#2a332e]'
                      }`}
                    >
                      {savedGenreSet.has(selectedGenre) ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      <span>
                        {savedGenreSet.has(selectedGenre) ? 'Saved Playlist' : 'Save Genre'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Clean Track List */}
              <div className="divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19]">
                {filteredBrowseTracks.length === 0 ? (
                  <div className="px-6 py-14 text-center space-y-2">
                    <p className="text-lg font-semibold text-[#121614] dark:text-[#f0ede6]">
                      No songs match your filters
                    </p>
                    <p className="text-base text-[#5c665f] dark:text-[#98a29b]">
                      {state.offlineOnly
                        ? 'Turn off Offline Only or download songs to see them here.'
                        : 'Try clearing your search or picking another genre.'}
                    </p>
                  </div>
                ) : (
                  filteredBrowseTracks.map((track, idx) =>
                    renderTrackRow(track, idx, filteredBrowseTracks, {
                      showGenre: selectedGenre === 'All',
                    })
                  )
                )}
              </div>
            </div>
          )}

          {/* 3. ARTISTS DIRECTORY & PROFILE VIEW */}
          {navTab === 'artists' && (
            <div className="space-y-5">
              {selectedArtistProfile ? (
                <div className="rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:border-[#2a312c] dark:bg-[#171c19]">
                  <ArtistProfileView
                    profile={selectedArtistProfile}
                    playerState={state}
                    trackById={trackById}
                    onBack={() => setSelectedArtistKey(null)}
                    backLabel="All Artists"
                  />
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="relative flex-1 max-w-md">
                      <Search className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-[#636c65] dark:text-[#8f9992]" />
                      <input
                        type="search"
                        value={artistQuery}
                        onChange={(e) => setArtistQuery(e.target.value)}
                        placeholder="Search artists..."
                        aria-label="Search artists"
                        className="w-full min-h-[48px] rounded-2xl border border-[#cfc8b9] bg-[#f8f5ef] py-2.5 pr-4 pl-12 text-base font-medium text-[#121614] placeholder:text-[#747d76] focus:border-[#1a3b2b] focus:outline-none dark:border-[#343c36] dark:bg-[#181d1a] dark:text-[#f0ede6]"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      {(
                        [
                          { id: 'songs', label: 'Most Songs' },
                          { id: 'liked', label: 'Most Liked' },
                          { id: 'name', label: 'A–Z' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setArtistSort(opt.id)}
                          className={`min-h-[44px] rounded-xl px-4 py-2 text-[15px] font-semibold cursor-pointer whitespace-nowrap ${
                            artistSort === opt.id
                              ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                              : 'bg-[#efeae0] text-[#353d37] hover:bg-[#e4ddd0] dark:bg-[#1d231f] dark:text-[#c7cec9]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {visibleArtistProfiles.map(({ profile, usableTracks, likedCount }) => {
                      const isSaved = savedArtistSet.has(profile.key);
                      return (
                        <div
                          key={profile.key}
                          className="flex flex-col justify-between gap-4 rounded-2xl border border-[#d8d1c2] bg-[#f8f5ef] p-4 dark:border-[#2a312c] dark:bg-[#181d1a]"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedArtistKey(profile.key)}
                            className="flex items-center gap-4 text-left cursor-pointer group"
                          >
                            <ArtistMosaicThumb
                              profile={profile}
                              trackById={trackById}
                              className="h-20 w-20 rounded-xl"
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <h3 className="truncate font-display text-xl font-bold text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#f0ede6] dark:group-hover:text-[#b8cfc0]">
                                {profile.name}
                              </h3>
                              <p className="text-sm font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                                {usableTracks.length}{' '}
                                {usableTracks.length === 1 ? 'song' : 'songs'}
                                {likedCount > 0 && ` · ${likedCount} liked`}
                              </p>
                              <p className="truncate text-sm text-[#707a72] dark:text-[#869089]">
                                {profile.genres.slice(0, 2).join(', ')}
                              </p>
                            </div>
                          </button>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                musicEngine.playArtistMix(profile.key, { shuffle: false })
                              }
                              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#1a3b2b] px-4 py-1.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                            >
                              <Play className="h-4 w-4 fill-current" />
                              <span>Play</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                musicEngine.playArtistMix(profile.key, { shuffle: true })
                              }
                              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#ebe6da] px-3.5 py-1.5 text-sm font-semibold text-[#232b26] hover:bg-[#e1dad0] dark:bg-[#232a25] dark:text-[#d5dbd7] cursor-pointer"
                            >
                              <Shuffle className="h-4 w-4" />
                              <span>Shuffle</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                musicEngine.addManyToQueue(usableTracks);
                                showActionToast(
                                  `Added ${profile.name} (${usableTracks.length} songs) to queue`,
                                  'queue'
                                );
                              }}
                              aria-label={`Add ${profile.name} songs to queue`}
                              title="Add to Queue"
                              className="flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-[#ebe6da] text-[#232b26] hover:bg-[#e1dad0] dark:bg-[#232a25] dark:text-[#d5dbd7] cursor-pointer"
                            >
                              <ListPlus className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => musicEngine.toggleSavedArtist(profile.key)}
                              aria-pressed={isSaved}
                              className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-sm font-semibold cursor-pointer ${
                                isSaved
                                  ? 'border-[#1a3b2b] bg-[#dce8df] text-[#153525] dark:border-[#b8cfc0] dark:bg-[#213328] dark:text-[#cfe6d7]'
                                  : 'border-[#c9c2b2] bg-transparent text-[#2b342e] hover:bg-[#eae3d4] dark:border-[#343c36] dark:text-[#d5dbd7]'
                              }`}
                            >
                              {isSaved ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                              <span>{isSaved ? 'Saved' : 'Save'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* 4. DEDICATED FAVORITES MUSIC SECTION */}
          {navTab === 'favorites' && (
            <div className="space-y-6">
              {/* Hero Banner with Rich Artwork, Stats & Actions */}
              <div className="relative overflow-hidden rounded-3xl border border-[#cfc8b9] bg-gradient-to-br from-[#f8f5ee] via-[#efeae0] to-[#e4ded0] p-6 sm:p-8 dark:border-[#2f3731] dark:from-[#1b221e] dark:via-[#161c18] dark:to-[#121613]">
                {/* Subtle blurred ambient glow */}
                <div className="pointer-events-none absolute -right-12 -top-12 h-64 w-64 rounded-full bg-[#1a3b2b]/15 blur-3xl dark:bg-[#b8cfc0]/10" />
                <div className="pointer-events-none absolute -bottom-12 -left-12 h-56 w-56 rounded-full bg-[#d4a373]/15 blur-3xl dark:bg-[#e07a5f]/10" />

                <div className="relative z-10 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4 sm:gap-6">
                    {/* Big Heart Mosaic Badge */}
                    <div className="flex h-20 w-20 sm:h-24 sm:w-24 shrink-0 items-center justify-center rounded-2xl bg-[#1a3b2b] text-[#fcfbf8] shadow-md dark:bg-[#b8cfc0] dark:text-[#141f19]">
                      <Heart className="h-10 w-10 sm:h-12 sm:w-12 fill-current" strokeWidth={1.8} />
                    </div>

                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold uppercase tracking-[0.14em] text-[#5d2833] dark:text-[#d4aeb4]">
                        Curated Collection
                      </p>
                      <h1 className="mt-1 font-display text-2xl sm:text-4xl font-extrabold text-[#121614] dark:text-[#f0ede6] truncate">
                        Favorite Songs
                      </h1>
                      <p className="mt-1.5 text-xs sm:text-sm text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                        <span>
                          {favoriteTracks.length} {favoriteTracks.length === 1 ? 'song' : 'songs'}
                        </span>
                        {totalFavoritesMinutes > 0 && (
                          <>
                            <span className="mx-2 opacity-40">·</span>
                            <span>About {totalFavoritesMinutes} min</span>
                          </>
                        )}
                        {favoriteGenres.length > 0 && (
                          <>
                            <span className="mx-2 opacity-40">·</span>
                            <span>
                              {favoriteGenres.length}{' '}
                              {favoriteGenres.length === 1 ? 'genre' : 'genres'}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Primary Hero Actions */}
                  {favoriteTracks.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          musicEngine.playTrackList(
                            filteredFavorites.length > 0 ? filteredFavorites : favoriteTracks,
                            {
                              shuffle: false,
                              filter: 'Favorites',
                            }
                          )
                        }
                        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 sm:px-5 py-2.5 text-sm sm:text-base font-semibold text-[#fcfbf8] shadow-sm hover:bg-[#132c20] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a5c2ae] cursor-pointer transition-colors"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Play All</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          musicEngine.playTrackList(
                            filteredFavorites.length > 0 ? filteredFavorites : favoriteTracks,
                            {
                              shuffle: true,
                              filter: 'Favorites',
                            }
                          )
                        }
                        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#cfc8b9] bg-[#fcfbf8] px-4 py-2.5 text-sm sm:text-base font-semibold text-[#171c19] hover:bg-[#eae4d7] dark:border-[#343c36] dark:bg-[#1f2622] dark:text-[#eae7e0] dark:hover:bg-[#27302b] cursor-pointer transition-colors"
                      >
                        <Shuffle className="h-4 w-4" strokeWidth={2.3} />
                        <span>Shuffle</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const target =
                            filteredFavorites.length > 0 ? filteredFavorites : favoriteTracks;
                          musicEngine.addManyToQueue(target);
                          showActionToast(
                            `Added ${target.length} songs to queue`,
                            'queue'
                          );
                        }}
                        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#cfc8b9] bg-[#fcfbf8] px-3.5 py-2.5 text-sm font-semibold text-[#171c19] hover:bg-[#eae4d7] dark:border-[#343c36] dark:bg-[#1f2622] dark:text-[#eae7e0] dark:hover:bg-[#27302b] cursor-pointer transition-colors"
                        title="Add all favorites to Queue"
                      >
                        <ListPlus className="h-4 w-4" strokeWidth={2.3} />
                        <span className="hidden sm:inline">Add to Queue</span>
                      </button>

                      {undownloadedFavorites.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            undownloadedFavorites.forEach((t) =>
                              musicEngine.downloadTrack(t)
                            );
                            showActionToast(
                              `Downloading ${undownloadedFavorites.length} favorites for offline playback`,
                              'offline'
                            );
                          }}
                          className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#cfc8b9] bg-[#fcfbf8] px-3.5 py-2.5 text-sm font-semibold text-[#171c19] hover:bg-[#eae4d7] dark:border-[#343c36] dark:bg-[#1f2622] dark:text-[#eae7e0] dark:hover:bg-[#27302b] cursor-pointer transition-colors"
                          title="Save all favorites for offline listening"
                        >
                          <Download className="h-4 w-4" strokeWidth={2.3} />
                          <span className="hidden sm:inline">Download All</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Search & Genre Filters when favorites exist */}
              {favoriteTracks.length > 0 && (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="relative flex-1 max-w-md">
                      <Search className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-[#636c65] dark:text-[#8f9992]" />
                      <input
                        type="search"
                        value={favoritesQuery}
                        onChange={(e) => setFavoritesQuery(e.target.value)}
                        placeholder="Search favorites by title, artist, or genre..."
                        className="w-full rounded-2xl border border-[#cfc8b9] bg-[#fcfbf8] py-2.5 pr-4 pl-12 text-base text-[#121614] placeholder:text-[#6a746d] focus:border-[#1a3b2b] focus:outline-none dark:border-[#343c36] dark:bg-[#171c19] dark:text-[#eae7e0]"
                      />
                      {favoritesQuery && (
                        <button
                          type="button"
                          onClick={() => setFavoritesQuery('')}
                          className="absolute top-1/2 right-3 -translate-y-1/2 text-xs text-[#5c665f] hover:text-[#121614] dark:text-[#98a29b] dark:hover:text-[#eae7e0] cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <p className="text-sm text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                      Showing {filteredFavorites.length} of {favoriteTracks.length}
                    </p>
                  </div>

                  {/* Genre Filter Chips */}
                  {favoriteGenres.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                      <button
                        type="button"
                        onClick={() => setFavoritesGenreFilter('All')}
                        className={`rounded-xl px-3 py-1.5 text-xs sm:text-sm font-semibold cursor-pointer transition-colors shrink-0 ${
                          favoritesGenreFilter === 'All'
                            ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                            : 'border border-[#d6cfc0] bg-[#fcfbf8] text-[#353d37] hover:bg-[#f0ece2] dark:border-[#2a312c] dark:bg-[#1a201c] dark:text-[#c7cec9]'
                        }`}
                      >
                        All Genres
                      </button>
                      {favoriteGenres.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setFavoritesGenreFilter(g)}
                          className={`rounded-xl px-3 py-1.5 text-xs sm:text-sm font-semibold cursor-pointer transition-colors shrink-0 ${
                            favoritesGenreFilter === g
                              ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                              : 'border border-[#d6cfc0] bg-[#fcfbf8] text-[#353d37] hover:bg-[#f0ece2] dark:border-[#2a312c] dark:bg-[#1a201c] dark:text-[#c7cec9]'
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Track list or Empty State */}
              {favoriteTracks.length === 0 ? (
                <div className="rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] px-6 py-16 text-center dark:border-[#2a312c] dark:bg-[#171c19]">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#f4efe5] text-[#5d2833] dark:bg-[#232b26] dark:text-[#d4aeb4]">
                    <Heart className="h-8 w-8 stroke-[1.8]" />
                  </div>
                  <h2 className="mt-4 font-display text-2xl font-bold text-[#121614] dark:text-[#eae7e0]">
                    No favorite songs yet
                  </h2>
                  <p className="mx-auto mt-2 max-w-md text-base text-[#5c665f] dark:text-[#98a29b]">
                    Tap the heart icon on any song or long-press to add it to your Favorites. All your loved songs will be collected right here.
                  </p>
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setNavTab('browse')}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-5 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#132c20] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                    >
                      <Search className="h-4 w-4" />
                      <span>Browse Songs</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setNavTab('artists')}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#cfc8b9] bg-[#fcfbf8] px-5 py-2.5 text-sm font-semibold text-[#171c19] hover:bg-[#eae4d7] dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer"
                    >
                      <UserRound className="h-4 w-4" />
                      <span>Explore Artists</span>
                    </button>
                  </div>
                </div>
              ) : filteredFavorites.length === 0 ? (
                <div className="rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] px-6 py-14 text-center dark:border-[#2a312c] dark:bg-[#171c19]">
                  <p className="text-base text-[#5c665f] dark:text-[#98a29b]">
                    No favorites match &ldquo;{favoritesQuery}&rdquo;
                    {favoritesGenreFilter !== 'All' ? ` in ${favoritesGenreFilter}` : ''}.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setFavoritesQuery('');
                      setFavoritesGenreFilter('All');
                    }}
                    className="mt-3 text-sm font-semibold text-[#1a3b2b] underline dark:text-[#b8cfc0] cursor-pointer"
                  >
                    Reset filter
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19] overflow-hidden">
                  {filteredFavorites.map((track, idx) =>
                    renderTrackRow(track, idx, filteredFavorites, {
                      showGenre: true,
                    })
                  )}
                </div>
              )}
            </div>
          )}

          {/* 5. DEDICATED OFFLINE MUSIC SECTION (Also shared inside Library -> Offline) */}
          {(navTab === 'offline' || (navTab === 'library' && libraryTab === 'offline')) && (
            <div className="space-y-6">
              {navTab === 'library' && (
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      {
                        id: 'favorites',
                        label: `Favorites (${favoriteTracks.length})`,
                      },
                      {
                        id: 'offline',
                        label: `Offline (${offlineTracks.length})`,
                      },
                      {
                        id: 'saved',
                        label: `Playlists (${savedArtistProfiles.length + savedGenreSummaries.length})`,
                      },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setLibraryTab(sub.id)}
                      className={`min-h-[46px] rounded-xl px-5 py-2 text-base font-semibold cursor-pointer whitespace-nowrap tabular-nums transition-colors ${
                        libraryTab === sub.id
                          ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'bg-[#efeae0] text-[#353d37] hover:bg-[#e4ddd0] dark:bg-[#1d231f] dark:text-[#c7cec9]'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Offline Control Deck */}
              <div className="rounded-2xl border border-[#ded7c8] bg-[#f4efe5] p-5 dark:border-[#2a312c] dark:bg-[#191f1b] space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-bold text-[#121614] dark:text-[#f0ede6]">
                      Offline Music
                    </h2>
                    <p className="text-sm sm:text-base font-medium text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                      {offlineTracks.length} {offlineTracks.length === 1 ? 'song' : 'songs'} downloaded ·{' '}
                      {formatBytes(state.offlineBytes)} stored locally · Zero mobile data playback
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => musicEngine.setOfflineOnly(!state.offlineOnly)}
                    aria-pressed={state.offlineOnly}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-[15px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                      state.offlineOnly
                        ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                        : 'border-[#c9c2b2] bg-[#fcfbf8] text-[#2b342e] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#202723] dark:text-[#d5dbd7]'
                    }`}
                  >
                    <WifiOff className="h-4 w-4" />
                    <span>{state.offlineOnly ? 'Offline Only: On' : 'Turn Offline Only On'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={offlineTracks.length === 0}
                    onClick={() =>
                      musicEngine.playTrackList(
                        filteredOfflineTracks.length > 0 ? filteredOfflineTracks : offlineTracks,
                        { shuffle: false, filter: 'Offline' }
                      )
                    }
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Play Offline</span>
                  </button>

                  <button
                    type="button"
                    disabled={offlineTracks.length === 0}
                    onClick={() => musicEngine.playShuffleMix('Offline')}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap"
                  >
                    <Shuffle className="h-4 w-4" />
                    <span>Shuffle</span>
                  </button>

                  <button
                    type="button"
                    disabled={offlineTracks.length === 0}
                    onClick={() => {
                      const pool =
                        filteredOfflineTracks.length > 0 ? filteredOfflineTracks : offlineTracks;
                      musicEngine.addManyToQueue(pool);
                      showActionToast(
                        `Added ${pool.length} offline ${pool.length === 1 ? 'song' : 'songs'} to queue`,
                        'queue'
                      );
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap"
                  >
                    <ListPlus className="h-4 w-4" />
                    <span>Add to Queue</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPreviewInitialTrack(stageTrack);
                      setShowPreviewPage(true);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#1a3b2b] dark:border-[#343c36] dark:bg-[#202723] dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                  >
                    <Headphones className="h-4 w-4" />
                    <span>22s Preview &amp; Batch Manager</span>
                  </button>

                  {offlineTracks.length > 0 && (
                    confirmClearOffline ? (
                      <div className="flex items-center gap-2 ml-auto">
                        <button
                          type="button"
                          onClick={async () => {
                            await musicEngine.clearAllDownloads();
                            setConfirmClearOffline(false);
                            showActionToast('Cleared all offline music downloads');
                          }}
                          className="min-h-[44px] rounded-xl bg-[#7c2828] px-4 py-2 text-sm font-semibold text-white cursor-pointer whitespace-nowrap"
                        >
                          Confirm Clear All
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearOffline(false)}
                          className="min-h-[44px] rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-3.5 py-2 text-sm font-semibold text-[#49524b] dark:border-[#343c36] dark:bg-[#202723] dark:text-[#a4aba5] cursor-pointer whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearOffline(true)}
                        className="ml-auto inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#d6b8b8] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#7c2828] hover:bg-[#f6e6e6] dark:border-[#4c3434] dark:bg-[#202723] dark:text-[#efb8b8] cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>Clear All</span>
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Active Downloads Banner */}
              {activeDownloadingTracks.length > 0 && (
                <div className="rounded-2xl border border-[#8fae9a] bg-[#e6efe9] p-4 dark:border-[#3c5746] dark:bg-[#1d2e24] space-y-2.5">
                  <p className="text-sm font-bold uppercase tracking-wider text-[#153525] dark:text-[#d5eadc]">
                    Downloading ({activeDownloadingTracks.length})
                  </p>
                  <div className="space-y-2">
                    {activeDownloadingTracks.map(({ track, pct }) => (
                      <div key={`dl-${track.id}`} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-sm font-semibold text-[#153525] dark:text-[#e1f1e6] tabular-nums">
                          <span className="truncate">
                            {track.title} · {track.artist}
                          </span>
                          <span>{pct >= 0 ? `${pct}%` : 'Saving...'}</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#c9dcd0] dark:bg-[#2c4435]">
                          <div
                            className="h-full rounded-full bg-[#1a3b2b] transition-all duration-150 dark:bg-[#b8cfc0]"
                            style={{ width: `${Math.max(8, pct >= 0 ? pct : 35)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Search & Genre Filters inside Offline Songs */}
              {offlineTracks.length > 0 && (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-[#636c65] dark:text-[#8f9992]" />
                    <input
                      type="search"
                      value={offlineQuery}
                      onChange={(e) => setOfflineQuery(e.target.value)}
                      placeholder="Search downloaded songs..."
                      aria-label="Search offline music"
                      className="w-full min-h-[48px] rounded-2xl border border-[#cfc8b9] bg-[#f8f5ef] py-2.5 pr-11 pl-12 text-base font-medium text-[#121614] placeholder:text-[#747d76] focus:border-[#1a3b2b] focus:outline-none dark:border-[#343c36] dark:bg-[#181d1a] dark:text-[#f0ede6]"
                    />
                    {offlineQuery && (
                      <button
                        type="button"
                        onClick={() => setOfflineQuery('')}
                        aria-label="Clear offline search"
                        className="absolute top-1/2 right-3 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-xl text-[#636c65] hover:bg-[#e7e0d2] dark:text-[#98a29b] cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {offlineGenresPresent.length > 1 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      <button
                        type="button"
                        onClick={() => setOfflineGenreFilter('All')}
                        className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                          offlineGenreFilter === 'All'
                            ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                            : 'bg-[#efeae0] text-[#353d37] hover:bg-[#e4ddd0] dark:bg-[#1d231f] dark:text-[#c7cec9]'
                        }`}
                      >
                        All ({offlineTracks.length})
                      </button>
                      {offlineGenresPresent.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setOfflineGenreFilter(g)}
                          className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                            offlineGenreFilter === g
                              ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                              : 'bg-[#efeae0] text-[#353d37] hover:bg-[#e4ddd0] dark:bg-[#1d231f] dark:text-[#c7cec9]'
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Saved Offline Tracklist */}
              <div className="divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19]">
                {offlineTracks.length === 0 && !state.offlineHydrated ? (
                  <div className="px-6 py-12 text-center space-y-2.5">
                    <Loader2
                      className="mx-auto h-7 w-7 animate-spin text-[#1a3b2b] dark:text-[#b8cfc0]"
                      aria-hidden="true"
                    />
                    <p className="text-base font-medium text-[#5c665f] dark:text-[#98a29b]">
                      Checking this device for saved offline songs...
                    </p>
                  </div>
                ) : offlineTracks.length === 0 ? (
                  <div className="px-6 py-12 text-center space-y-2.5">
                    <HardDrive
                      className="mx-auto h-9 w-9 text-[#1a3b2b] dark:text-[#b8cfc0]"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <p className="text-lg font-semibold text-[#121614] dark:text-[#f0ede6]">
                      Your offline shelf is empty
                    </p>
                    <p className="mx-auto max-w-md text-base text-[#5c665f] dark:text-[#98a29b]">
                      Tap the Download icon on any song below or while browsing to keep full audio ready with zero mobile data.
                    </p>
                  </div>
                ) : filteredOfflineTracks.length === 0 ? (
                  <p className="px-6 py-12 text-center text-base text-[#5c665f] dark:text-[#98a29b]">
                    No downloaded songs match your search or genre filter.
                  </p>
                ) : (
                  filteredOfflineTracks.map((track, idx) =>
                    renderTrackRow(track, idx, filteredOfflineTracks, {
                      showGenre: true,
                      showFileSize: true,
                      showShare: true,
                    })
                  )
                )}
              </div>

              {/* Account-remembered offline songs not currently stored on this device/origin */}
              {cloudOnlyOfflineTracks.length > 0 && (
                <div className="space-y-3 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d6cfc0] bg-[#f4efe5] p-4 dark:border-[#2a312c] dark:bg-[#191f1b]">
                    <div className="space-y-0.5">
                      <h3 className="font-display text-lg sm:text-xl font-bold text-[#121614] dark:text-[#f0ede6]">
                        Previously Saved on Your Account ({cloudOnlyOfflineTracks.length})
                      </h3>
                      <p className="text-sm text-[#5c665f] dark:text-[#98a29b]">
                        These songs were saved offline on another device or earlier browser session. Restore them to play with zero mobile data here.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={batchDownloading}
                      onClick={() =>
                        void handleDownloadBatchOffline(
                          cloudOnlyOfflineTracks,
                          `Restoring ${cloudOnlyOfflineTracks.length} offline ${cloudOnlyOfflineTracks.length === 1 ? 'song' : 'songs'}...`
                        )
                      }
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                    >
                      {batchDownloading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      <span>Restore All Offline</span>
                    </button>
                  </div>
                  <div className="divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19]">
                    {cloudOnlyOfflineTracks.map((track, idx) =>
                      renderTrackRow(track, idx, cloudOnlyOfflineTracks, {
                        showGenre: true,
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Ready to Save Offline Suggestions Shelf */}
              {quickDownloadSuggestions.length > 0 && (
                <div className="space-y-3 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-lg sm:text-xl font-bold text-[#121614] dark:text-[#f0ede6]">
                        {downloadableFavorites.length > 0
                          ? 'Save Your Favorites & Top Picks Offline'
                          : 'Ready to Save Offline'}
                      </h3>
                      <p className="text-sm text-[#5c665f] dark:text-[#98a29b]">
                        Tap download on any song to store it cleanly in offline storage.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {downloadableFavorites.length > 0 && (
                        <button
                          type="button"
                          disabled={batchDownloading}
                          onClick={() =>
                            void handleDownloadBatchOffline(
                              downloadableFavorites.slice(0, 10),
                              `Downloading ${Math.min(10, downloadableFavorites.length)} favorite songs offline...`
                            )
                          }
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-55 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                        >
                          <Download className="h-4 w-4" />
                          <span>
                            Download Favorites ({Math.min(10, downloadableFavorites.length)})
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={batchDownloading}
                        onClick={() =>
                          void handleDownloadBatchOffline(
                            quickDownloadSuggestions.slice(0, 5),
                            'Saving 5 suggested songs offline...'
                          )
                        }
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#f8f5ef] px-4 py-2 text-sm font-semibold text-[#171c19] hover:bg-[#eae3d4] disabled:opacity-55 dark:border-[#343c36] dark:bg-[#1d231f] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap"
                      >
                        {batchDownloading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                        <span>Save 5 Shown</span>
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19]">
                    {quickDownloadSuggestions.map((track, idx) =>
                      renderTrackRow(track, idx, quickDownloadSuggestions, {
                        showGenre: true,
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. PERSONAL LIBRARY VIEW (Favorites, Offline, Saved Mix) */}
          {navTab === 'library' && libraryTab !== 'offline' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    {
                      id: 'favorites',
                      label: `Favorites (${favoriteTracks.length})`,
                    },
                    {
                      id: 'offline',
                      label: `Offline (${offlineTracks.length})`,
                    },
                    {
                      id: 'saved',
                      label: `Playlists (${savedArtistProfiles.length + savedGenreSummaries.length})`,
                    },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setLibraryTab(sub.id)}
                    className={`min-h-[46px] rounded-xl px-5 py-2 text-base font-semibold cursor-pointer whitespace-nowrap tabular-nums transition-colors ${
                      libraryTab === sub.id
                        ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                        : 'bg-[#efeae0] text-[#353d37] hover:bg-[#e4ddd0] dark:bg-[#1d231f] dark:text-[#c7cec9]'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              {/* Favorites Subtab */}
              {libraryTab === 'favorites' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ded7c8] bg-[#f4efe5] px-4 py-3.5 dark:border-[#2a312c] dark:bg-[#191f1b]">
                    <div>
                      <h2 className="font-display text-xl font-bold text-[#121614] dark:text-[#f0ede6]">
                        Liked Songs
                      </h2>
                      <p className="text-sm text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                        {favoriteTracks.length} {favoriteTracks.length === 1 ? 'song' : 'songs'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={favoriteTracks.length === 0}
                        onClick={() =>
                          musicEngine.playTrackList(favoriteTracks, {
                            shuffle: false,
                            filter: 'Favorites',
                          })
                        }
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Play Favorites</span>
                      </button>
                      <button
                        type="button"
                        disabled={favoriteTracks.length === 0}
                        onClick={() => musicEngine.playShuffleMix('Favorites')}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer"
                      >
                        <Shuffle className="h-4 w-4" />
                        <span>Shuffle</span>
                      </button>
                      <button
                        type="button"
                        disabled={favoriteTracks.length === 0}
                        onClick={() => {
                          musicEngine.addManyToQueue(favoriteTracks);
                          showActionToast(
                            `Added ${favoriteTracks.length} liked songs to queue`,
                            'queue'
                          );
                        }}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer"
                      >
                        <ListPlus className="h-4 w-4" />
                        <span>Add to Queue</span>
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19]">
                    {favoriteTracks.length === 0 ? (
                      <p className="px-6 py-14 text-center text-base text-[#5c665f] dark:text-[#98a29b]">
                        Tap the heart icon on any song to save it to your Favorites.
                      </p>
                    ) : (
                      favoriteTracks.map((track, idx) =>
                        renderTrackRow(track, idx, favoriteTracks, { showGenre: true })
                      )
                    )}
                  </div>
                </div>
              )}

              {/* Saved Playlists (Saved Artists & Genres playable in order or shuffle) */}
              {libraryTab === 'saved' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ded7c8] bg-[#f4efe5] px-4 py-3.5 dark:border-[#2a312c] dark:bg-[#191f1b]">
                    <div>
                      <h2 className="font-magazine text-xl sm:text-2xl font-extrabold tracking-[-0.025em] text-[#121614] dark:text-[#f0ede6]">
                        Saved Playlists
                      </h2>
                      <p className="text-sm text-[#5c665f] dark:text-[#98a29b] tabular-nums">
                        {savedArtistProfiles.length} {savedArtistProfiles.length === 1 ? 'artist' : 'artists'} · {savedGenreSummaries.length} {savedGenreSummaries.length === 1 ? 'genre' : 'genres'} · {savedMixTracks.length} songs combined
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={savedMixTracks.length === 0}
                        onClick={() => musicEngine.playSavedGenresMix(false)}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-[15px] font-semibold text-[#fcfbf8] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Play All In Order</span>
                      </button>
                      <button
                        type="button"
                        disabled={savedMixTracks.length === 0}
                        onClick={() => musicEngine.playSavedGenresMix(true)}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#171c19] disabled:opacity-45 dark:border-[#343c36] dark:bg-[#202723] dark:text-[#eae7e0] cursor-pointer"
                      >
                        <Shuffle className="h-4 w-4" />
                        <span>Shuffle All</span>
                      </button>
                      {hasSavedPlaylists && (
                        <button
                          type="button"
                          onClick={() => musicEngine.clearAllSavedMix()}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#d6b8b8] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#7c2828] hover:bg-[#f6e6e6] dark:border-[#4c3434] dark:bg-[#202723] dark:text-[#efb8b8] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                          <span>Clear All</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Genre Picker (directly under Saved Playlists summary) */}
                  <div className="space-y-2.5">
                    <h3 className="text-base font-bold text-[#121614] dark:text-[#f0ede6]">
                      Add or Remove Genres
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {allMusicGenres.map((genre) => {
                        const active = savedGenreSet.has(genre);
                        return (
                          <button
                            key={genre}
                            type="button"
                            onClick={() => musicEngine.toggleSavedGenre(genre)}
                            aria-pressed={active}
                            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-sm sm:text-[15px] font-semibold cursor-pointer transition-colors ${
                              active
                                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                                : 'border-[#cfc8b9] bg-[#f8f5ef] text-[#2b342e] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#181d1a] dark:text-[#d5dbd7]'
                            }`}
                          >
                            {active ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                            <span>{genre}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Artist Picker (just under the genres) */}
                  <div className="space-y-2.5">
                    <h3 className="text-base font-bold text-[#121614] dark:text-[#f0ede6]">
                      Add or Remove Artists
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {artistProfiles.map((profile) => {
                        const active = savedArtistSet.has(profile.key);
                        return (
                          <button
                            key={`picker-artist-${profile.key}`}
                            type="button"
                            onClick={() => musicEngine.toggleSavedArtist(profile.key)}
                            aria-pressed={active}
                            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-sm sm:text-[15px] font-semibold cursor-pointer transition-colors ${
                              active
                                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                                : 'border-[#cfc8b9] bg-[#f8f5ef] text-[#2b342e] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#181d1a] dark:text-[#d5dbd7]'
                            }`}
                          >
                            {active ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                            <span>{profile.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {savedMixTracks.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="text-base font-bold text-[#121614] dark:text-[#f0ede6]">
                        All Songs in Saved Playlists ({savedMixTracks.length})
                      </h3>
                      <div className="divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19]">
                        {savedMixTracks.map((track, idx) =>
                          renderTrackRow(track, idx, savedMixTracks, { showGenre: true })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 5. INTERACTIVE QUEUE EDITOR VIEW */}
          {navTab === 'queue' && (
            <div className="space-y-6">
              {/* Now Playing Card */}
              <div className="space-y-3">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#121614] dark:text-[#f0ede6]">
                  Now Playing
                </h2>
                {detailedQueue.nowPlaying ? (
                  <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#8fae9a] bg-[#e6efe9] p-4 dark:border-[#3d5948] dark:bg-[#1e2d24]">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <SongCoverThumb
                        track={detailedQueue.nowPlaying}
                        className="h-14 w-14 shrink-0 rounded-xl ring-1 ring-black/10 dark:ring-white/10"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-lg font-bold text-[#143324] dark:text-[#d5eadc]">
                          {detailedQueue.nowPlaying.title}
                        </p>
                        <p className="truncate text-base font-medium text-[#3b5747] dark:text-[#acc6b5]">
                          {detailedQueue.nowPlaying.artist}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => musicEngine.togglePlayPause()}
                      aria-label={state.isPlaying ? 'Pause' : 'Play'}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                    >
                      {state.isPlaying ? (
                        <Pause className="h-5 w-5 fill-current" />
                      ) : (
                        <Play className="h-5 w-5 fill-current translate-x-[0.5px]" />
                      )}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#d6cfc0] bg-[#f8f5ef] px-5 py-6 text-base text-[#5c665f] dark:border-[#2a312c] dark:bg-[#181d1a] dark:text-[#98a29b]">
                    Nothing playing right now. Choose any song from Home or Browse.
                  </div>
                )}
              </div>

              {/* Upcoming Editable Queue */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-[#121614] dark:text-[#f0ede6]">
                      Next in Queue ({detailedQueue.totalUpcoming})
                    </h2>
                    <p className="text-sm text-[#5c665f] dark:text-[#98a29b]">
                      {queueDragUi
                        ? 'Slide up or down to move song, then release to drop.'
                        : 'Press and hold any song (or drag the handle) to move it up or down.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setNavTab('browse')}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c9c2b2] bg-[#f8f5ef] px-4 py-2 text-[15px] font-semibold text-[#171c19] hover:bg-[#eae3d4] dark:border-[#343c36] dark:bg-[#1d231f] dark:text-[#eae7e0] cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Add Songs</span>
                    </button>
                    {detailedQueue.totalUpcoming > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          musicEngine.clearUpcomingQueue();
                          showActionToast('Cleared upcoming queue');
                        }}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#d6b8b8] bg-[#fcfbf8] px-4 py-2 text-[15px] font-semibold text-[#7c2828] hover:bg-[#f6e6e6] dark:border-[#4c3434] dark:bg-[#202723] dark:text-[#efb8b8] cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>Clear Queue</span>
                      </button>
                    )}
                  </div>
                </div>

                {queueDragUi && (
                  <div
                    role="status"
                    className="rounded-2xl border border-[#8fae9a] bg-[#e5efe8] px-4 py-2.5 text-sm font-semibold text-[#153525] dark:border-[#3c5746] dark:bg-[#1d2e24] dark:text-[#d5eadc]"
                  >
                    Moving "{queueDragUi.trackTitle}" to #{queueDragUi.toPos + 1} — slide up or down, then release.
                  </div>
                )}

                <div
                  ref={queueListRef}
                  className={`divide-y divide-[#e7e0d2] rounded-3xl border border-[#d6cfc0] bg-[#fcfbf8] dark:divide-[#252c27] dark:border-[#2a312c] dark:bg-[#171c19] ${
                    queueDragUi ? 'touch-none' : ''
                  }`}
                >
                  {detailedQueue.upcoming.length === 0 ? (
                    <div className="px-6 py-14 text-center space-y-3">
                      <p className="text-lg font-semibold text-[#121614] dark:text-[#f0ede6]">
                        Your queue is empty
                      </p>
                      <p className="text-base text-[#5c665f] dark:text-[#98a29b]">
                        Use Play Next or Add to Queue on any song while browsing.
                      </p>
                      <button
                        type="button"
                        onClick={() => setNavTab('browse')}
                        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-5 py-2.5 text-base font-semibold text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                      >
                        <Search className="h-4 w-4" />
                        <span>Browse Music</span>
                      </button>
                    </div>
                  ) : (
                    detailedQueue.upcoming.map(({ track, queueIndex }, listPos) => {
                      const canMoveUp = listPos > 0;
                      const minUpcomingIndex = detailedQueue.upcoming[0]?.queueIndex ?? queueIndex;
                      const isDraggingThis = queueDragUi?.fromPos === listPos;

                      let shiftY = 0;
                      if (queueDragUi && !isDraggingThis) {
                        if (
                          queueDragUi.toPos > queueDragUi.fromPos &&
                          listPos > queueDragUi.fromPos &&
                          listPos <= queueDragUi.toPos
                        ) {
                          shiftY = -queueDragUi.rowHeight;
                        } else if (
                          queueDragUi.toPos < queueDragUi.fromPos &&
                          listPos >= queueDragUi.toPos &&
                          listPos < queueDragUi.fromPos
                        ) {
                          shiftY = queueDragUi.rowHeight;
                        }
                      }

                      const beginQueueHold = (opts: {
                        inputKind: 'touch' | 'mouse';
                        touchId: number | null;
                        clientX: number;
                        clientY: number;
                        immediate: boolean;
                      }) => {
                        if (detailedQueue.upcoming.length < 2) return;
                        const listEl = queueListRef.current;
                        if (!listEl) return;

                        if (queueDragSessionRef.current?.timerId != null) {
                          window.clearTimeout(queueDragSessionRef.current.timerId);
                        }

                        const listRect = listEl.getBoundingClientRect();
                        const rows = Array.from(
                          listEl.querySelectorAll<HTMLElement>('[data-queue-pos]')
                        )
                          .map((el) => {
                            const pos = Number(el.dataset.queuePos);
                            const qIdx = Number(el.dataset.queueIndex);
                            if (!Number.isFinite(pos) || !Number.isFinite(qIdx)) return null;
                            const r = el.getBoundingClientRect();
                            return {
                              pos,
                              queueIndex: qIdx,
                              topInList: r.top - listRect.top,
                              height: r.height,
                              bottomInList: r.bottom - listRect.top,
                              midInList: r.top - listRect.top + r.height / 2,
                            };
                          })
                          .filter((item): item is QueueRowMetric => item !== null)
                          .sort((a, b) => a.pos - b.pos);

                        if (rows.length < 2) return;
                        const fromHeight = rows.find((r) => r.pos === listPos)?.height ?? 74;

                        lastDragClientRef.current = { x: opts.clientX, y: opts.clientY };

                        const session: QueueDragSession = {
                          mode: 'pending',
                          inputKind: opts.inputKind,
                          touchId: opts.touchId,
                          fromPos: listPos,
                          fromQueueIndex: queueIndex,
                          trackTitle: track.title,
                          startClientX: opts.clientX,
                          startClientY: opts.clientY,
                          startPointerInList: opts.clientY - listRect.top,
                          rows,
                          toPos: listPos,
                          deltaY: 0,
                          timerId: null,
                        };
                        queueDragSessionRef.current = session;

                        const activateDrag = () => {
                          if (queueDragSessionRef.current !== session || session.mode === 'dragging') {
                            return;
                          }
                          session.mode = 'dragging';
                          session.timerId = null;
                          suppressClickUntilRef.current = Date.now() + 700;
                          document.body.style.userSelect = 'none';
                          if (
                            typeof navigator !== 'undefined' &&
                            typeof navigator.vibrate === 'function'
                          ) {
                            navigator.vibrate(18);
                          }
                          setQueueDragUi({
                            fromPos: listPos,
                            toPos: listPos,
                            deltaY: 0,
                            rowHeight: fromHeight,
                            trackTitle: track.title,
                          });
                        };

                        if (opts.immediate) {
                          activateDrag();
                        } else {
                          session.timerId = window.setTimeout(activateDrag, 220);
                        }
                      };

                      const rowTransformStyle = isDraggingThis
                        ? {
                            transform: `translate3d(0, ${queueDragUi.deltaY}px, 0) scale(1.015)`,
                          }
                        : shiftY !== 0
                        ? { transform: `translate3d(0, ${shiftY}px, 0)` }
                        : undefined;

                      const displayedSlotNumber = isDraggingThis
                        ? queueDragUi.toPos + 1
                        : shiftY < 0
                        ? listPos
                        : shiftY > 0
                        ? listPos + 2
                        : listPos + 1;

                      return (
                        <div
                          key={`queue-slot-${queueIndex}-${track.id}`}
                          data-queue-pos={listPos}
                          data-queue-index={queueIndex}
                          style={rowTransformStyle}
                          onDragStart={(e) => e.preventDefault()}
                          onTouchStart={(e) => {
                            const targetEl = e.target as HTMLElement | null;
                            if (targetEl?.closest('[data-action-btn="true"], input, a')) return;
                            const touch = e.changedTouches[0];
                            if (!touch) return;
                            const isGrip = Boolean(targetEl?.closest('[data-drag-handle="true"]'));
                            beginQueueHold({
                              inputKind: 'touch',
                              touchId: touch.identifier,
                              clientX: touch.clientX,
                              clientY: touch.clientY,
                              immediate: isGrip,
                            });
                          }}
                          onPointerDown={(e) => {
                            if (e.pointerType === 'touch' || e.button !== 0) return;
                            const targetEl = e.target as HTMLElement | null;
                            if (targetEl?.closest('[data-action-btn="true"], input, a')) return;
                            const isGrip = Boolean(targetEl?.closest('[data-drag-handle="true"]'));
                            if (isGrip) e.preventDefault();
                            beginQueueHold({
                              inputKind: 'mouse',
                              touchId: null,
                              clientX: e.clientX,
                              clientY: e.clientY,
                              immediate: isGrip,
                            });
                          }}
                          onContextMenu={(e) => e.preventDefault()}
                          className={`flex select-none [-webkit-touch-callout:none] items-center gap-2.5 sm:gap-3 px-3 sm:px-5 py-3 min-h-[74px] ${
                            isDraggingThis
                              ? 'relative z-20 touch-none bg-[#dce8df] ring-2 ring-[#1a3b2b] shadow-[0_14px_34px_rgba(18,22,20,0.22)] dark:bg-[#223529] dark:ring-[#b8cfc0] transition-none'
                              : queueDragUi
                              ? 'transition-transform duration-150 ease-out bg-[#fcfbf8] dark:bg-[#171c19]'
                              : 'transition-colors hover:bg-[#f2ede2] dark:hover:bg-[#1d231f]'
                          }`}
                        >
                          <span
                            data-drag-handle="true"
                            aria-hidden="true"
                            title="Hold and drag to move"
                            className={`flex h-11 w-9 shrink-0 touch-none items-center justify-center rounded-xl cursor-grab active:cursor-grabbing ${
                              isDraggingThis
                                ? 'bg-[#cfe1d4] text-[#1a3b2b] dark:bg-[#2d4537] dark:text-[#d5eadc]'
                                : 'text-[#879088] hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:text-[#768079] dark:hover:bg-[#272f2a] dark:hover:text-[#b8cfc0]'
                            }`}
                          >
                            <GripVertical className="h-5 w-5" />
                          </span>

                          <span
                            className={`w-6 text-center text-sm font-bold tabular-nums ${
                              isDraggingThis
                                ? 'text-[#1a3b2b] dark:text-[#cde3d5]'
                                : 'text-[#737d75] dark:text-[#869089]'
                            }`}
                          >
                            {displayedSlotNumber}
                          </span>

                          <button
                            type="button"
                            onClick={(e) => {
                              if (Date.now() < suppressClickUntilRef.current) {
                                e.preventDefault();
                                e.stopPropagation();
                                return;
                              }
                              musicEngine.playQueueIndex(queueIndex);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer"
                          >
                            <SongCoverThumb
                              track={track}
                              className="h-12 w-12 shrink-0 rounded-xl ring-1 ring-black/10 dark:ring-white/10"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-magazine text-[16px] sm:text-[18px] font-extrabold tracking-[-0.025em] text-[#121614] dark:text-[#f0ede6]">
                                {track.title}
                              </p>
                              <p className="truncate text-sm sm:text-[15px] font-medium text-[#566058] dark:text-[#9ea7a0]">
                                {track.artist}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            {canMoveUp && (
                              <button
                                type="button"
                                data-action-btn="true"
                                onClick={() =>
                                  musicEngine.moveQueueItem(queueIndex, minUpcomingIndex)
                                }
                                aria-label={`Move ${track.title} to Play Next`}
                                title="Move to Play Next"
                                className="hidden sm:flex h-11 w-11 items-center justify-center rounded-xl text-[#4c564f] hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:text-[#a2aba4] dark:hover:bg-[#272f2a] dark:hover:text-[#d2e7da] cursor-pointer"
                              >
                                <ListStart className="h-5 w-5" />
                              </button>
                            )}

                            <button
                              type="button"
                              data-action-btn="true"
                              onClick={() => musicEngine.removeFromQueue(queueIndex)}
                              aria-label={`Remove ${track.title} from queue`}
                              title="Remove from Queue"
                              className="flex h-11 w-11 items-center justify-center rounded-xl text-[#6c756e] hover:bg-[#f2dede] hover:text-[#7c2828] dark:text-[#98a29b] dark:hover:bg-[#332020] dark:hover:text-[#efb8b8] cursor-pointer"
                            >
                              <X className="h-5 w-5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Long-Press & More Song Options Bottom Sheet */}
      <SongOptionsSheet
        track={sheetTrack}
        playerState={state}
        sharingTrackId={sharingTrackId}
        onClose={() => setSheetTrack(null)}
        onPlayNow={(t) => handlePlayFromContext(t, sheetContextTracks)}
        onPlayNext={(t) => handlePlayNextTrack(t)}
        onAddToQueue={(t) => handleAddToQueueTrack(t)}
        onToggleFavorite={(t) => {
          const wasFav = favoriteIdSet.has(t.id);
          musicEngine.toggleFavorite(t.id);
          showActionToast(
            wasFav ? `Removed "${t.title}" from Favorites` : `Added "${t.title}" to Favorites`,
            wasFav ? undefined : 'favorites'
          );
        }}
        onTogglePreview={(t) => void musicEngine.togglePreview(t)}
        onToggleDownload={(t) => {
          if (downloadedIdSet.has(t.id)) {
            void musicEngine.removeDownload(t.id);
            showActionToast(`Removed offline copy: ${t.title}`);
          } else {
            void musicEngine.downloadTrack(t);
            showActionToast(`Downloading "${t.title}" for offline playback`);
          }
        }}
        onShareOffline={(t) => void handleShareOffline(t)}
        onOpenArtist={(key) => handleOpenArtist(key)}
        onToggleSaveArtistOrGenre={(t) => {
          const ap = getPrimaryArtistProfileForTrack(t);
          if (ap) {
            const wasSaved = savedArtistSet.has(ap.key);
            musicEngine.toggleSavedArtist(ap.key);
            showActionToast(
              wasSaved
                ? `Removed ${ap.name} from Saved Playlists`
                : `Saved ${ap.name} to Saved Playlists`
            );
          } else {
            const wasSaved = savedGenreSet.has(t.genre);
            musicEngine.toggleSavedGenre(t.genre);
            showActionToast(
              wasSaved
                ? `Removed ${t.genre} from Saved Playlists`
                : `Saved ${t.genre} to Saved Playlists`
            );
          }
        }}
      />
    </section>
  );
}
