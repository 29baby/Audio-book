import { MUSIC_CATALOG, type MusicGenre, type MusicTrack } from '../data/musicCatalog';

export interface ArtistProfile {
  /** Normalized lowercase key used for matching and savedArtists persistence. */
  key: string;
  /** Human-friendly display name (most canonical casing found in catalog). */
  name: string;
  /** All qualified tracks credited to this artist. */
  tracks: MusicTrack[];
  /** Number of tracks credited to this artist. */
  trackCount: number;
  /** Representative genres sorted by frequency. */
  genres: MusicGenre[];
  /** Up to 4 artwork URLs for mosaic/profile display. */
  coverTrackIds: string[];
}

const KNOWN_KEEP_AMP = new Set([
  'florence + the machine',
  'hall & oates',
  'simon & garfunkel',
  'earth, wind & fire',
  'brooks & dunn',
  'mumford & sons',
  'above & beyond',
  'chase & status',
  'tame impala',
]);

const DISPLAY_NAME_OVERRIDES = new Map<string, string>([
  ['jay-z', 'JAY-Z'],
  ['nba youngboy', 'NBA YoungBoy'],
  ['mf doom', 'MF DOOM'],
  ['tyler, the creator', 'Tyler, The Creator'],
  ['andrea bocelli', 'Andrea Bocelli'],
  ['andré rieu', 'André Rieu'],
  ['andre rieu', 'André Rieu'],
  ['ovrkast.', 'Ovrkast.'],
  ['ovrkast', 'Ovrkast.'],
  ['lil yachty', 'Lil Yachty'],
  ['lil wayne', 'Lil Wayne'],
  ['playboi carti', 'Playboi Carti'],
  ['wendy kokkelkoren', 'Wendy Kokkelkoren'],
  ['dj harrison', 'DJ Harrison'],
  ['dj khaled', 'DJ Khaled'],
]);

const NON_ARTIST_LABELS = new Set([
  'unknown',
  'unknown artist',
  'various',
  'various artists',
  'opera vocal',
  'opera aria',
  'oratorio chorus',
  'edison archive',
  'wichita state chamber',
  'american symphony',
  'sodero\'s band',
]);

/**
 * Strips archive/editorial annotations like "(Musopen)", "· Strings", "feat. ...",
 * and returns a clean canonical artist name list for a track.
 * Preserves tracks in their original genres/tabs without moving or removing them.
 */
export function extractTrackArtists(rawArtist: string): string[] {
  if (!rawArtist) return [];
  // Drop style/ensemble descriptors after middle dot
  let cleaned = rawArtist.split('·')[0].trim();
  // Drop trailing "(Musopen)" / "(Official)" / "(Topic)" style tags
  cleaned = cleaned
    .replace(/\s*\((?:musopen|archive|topic|official|vocal|recording|live)\)\s*/gi, ' ')
    .replace(/\s+-\s+topic$/i, '')
    .trim();
  // Drop featured artist tails from the primary credit string
  cleaned = cleaned.replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, '').trim();
  // Handle slash-separated classical pairings like "Bach / Gounod" or "abott, homer, caruso & scotti"
  cleaned = cleaned.replace(/\s+\/\s+/g, ' & ').trim();

  if (!cleaned) return [];
  const lowerWhole = cleaned.toLowerCase();
  if (KNOWN_KEEP_AMP.has(lowerWhole)) {
    return [cleaned];
  }

  // Split collaborations on " & ", " x ", or " + " (but NOT commas inside "Tyler, The Creator"!)
  const parts = cleaned
    .split(/\s+(?:&|x|\+)\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const k = normalizeArtistKey(part);
    if (!k || NON_ARTIST_LABELS.has(k) || seen.has(k)) continue;
    // Skip ensemble/instrument generic suffixes if split out
    if (/^(?:strings|orchestra|chorus|choir|harp|ensemble|band|vocal|aria)$/i.test(part)) {
      continue;
    }
    seen.add(k);
    unique.push(part);
  }
  return unique;
}

export function normalizeArtistKey(name: string): string {
  const lowered = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return lowered;
}

function chooseDisplayName(key: string, candidates: Map<string, number>): string {
  const override = DISPLAY_NAME_OVERRIDES.get(key);
  if (override) return override;
  let best = key;
  let bestScore = -1;
  for (const [name, count] of candidates) {
    // Prefer properly capitalized / accented names with highest frequency
    const hasUpper = /[A-Z]/.test(name) ? 1 : 0;
    const hasAccent = /[^\x00-\x7f]/.test(name) ? 0.5 : 0;
    const score = count + hasUpper * 0.25 + hasAccent;
    if (score > bestScore) {
      bestScore = score;
      best = name;
    }
  }
  return best;
}

let cachedAllProfiles: ArtistProfile[] | null = null;
let cachedProfileByKey: Map<string, ArtistProfile> | null = null;
let cachedTrackKeysById: Map<string, string[]> | null = null;

function ensureArtistIndex(): {
  profiles: ArtistProfile[];
  byKey: Map<string, ArtistProfile>;
  trackKeysById: Map<string, string[]>;
} {
  if (cachedAllProfiles && cachedProfileByKey && cachedTrackKeysById) {
    return {
      profiles: cachedAllProfiles,
      byKey: cachedProfileByKey,
      trackKeysById: cachedTrackKeysById,
    };
  }

  const tracksByKey = new Map<string, MusicTrack[]>();
  const namesByKey = new Map<string, Map<string, number>>();
  const trackKeysById = new Map<string, string[]>();

  for (const track of MUSIC_CATALOG) {
    const names = extractTrackArtists(track.artist);
    const keys: string[] = [];
    for (const rawName of names) {
      const key = normalizeArtistKey(rawName);
      if (!key) continue;
      keys.push(key);
      let list = tracksByKey.get(key);
      if (!list) {
        list = [];
        tracksByKey.set(key, list);
      }
      if (!list.some((existing) => existing.id === track.id)) {
        list.push(track);
      }
      let nameCounts = namesByKey.get(key);
      if (!nameCounts) {
        nameCounts = new Map();
        namesByKey.set(key, nameCounts);
      }
      nameCounts.set(rawName, (nameCounts.get(rawName) ?? 0) + 1);
    }
    trackKeysById.set(track.id, keys);
  }

  const profiles: ArtistProfile[] = [];
  const byKey = new Map<string, ArtistProfile>();

  for (const [key, tracks] of tracksByKey) {
    if (tracks.length < 3) continue;
    const genreCounts = new Map<MusicGenre, number>();
    for (const t of tracks) {
      genreCounts.set(t.genre, (genreCounts.get(t.genre) ?? 0) + 1);
    }
    const genres = Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([g]) => g);

    const coverTrackIds = tracks
      .filter((t) => Boolean(t.artworkUrl))
      .slice(0, 4)
      .map((t) => t.id);
    if (coverTrackIds.length < 4) {
      for (const t of tracks) {
        if (coverTrackIds.length >= 4) break;
        if (!coverTrackIds.includes(t.id)) coverTrackIds.push(t.id);
      }
    }

    const profile: ArtistProfile = {
      key,
      name: chooseDisplayName(key, namesByKey.get(key) ?? new Map()),
      tracks,
      trackCount: tracks.length,
      genres,
      coverTrackIds,
    };
    profiles.push(profile);
    byKey.set(key, profile);
  }

  profiles.sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name));
  cachedAllProfiles = profiles;
  cachedProfileByKey = byKey;
  cachedTrackKeysById = trackKeysById;
  return { profiles, byKey, trackKeysById };
}

/** Returns all artist profiles with 3 or more tracks, sorted by catalog count descending. */
export function getQualifiedArtistProfiles(): ArtistProfile[] {
  return ensureArtistIndex().profiles;
}

/** Returns the ArtistProfile for a normalized artist key, if qualified (3+ tracks). */
export function getArtistProfileByKey(key: string): ArtistProfile | null {
  if (!key) return null;
  return ensureArtistIndex().byKey.get(normalizeArtistKey(key)) ?? null;
}

/** Returns the primary qualified ArtistProfile for a given track, if any. */
export function getPrimaryArtistProfileForTrack(track: MusicTrack | null | undefined): ArtistProfile | null {
  if (!track) return null;
  const { byKey, trackKeysById } = ensureArtistIndex();
  const keys = trackKeysById.get(track.id) ?? [];
  for (const key of keys) {
    const profile = byKey.get(key);
    if (profile) return profile;
  }
  return null;
}

/** Returns true if a track belongs to any of the provided normalized artist keys. */
export function trackMatchesAnyArtist(trackId: string, artistKeys: ReadonlySet<string>): boolean {
  if (artistKeys.size === 0) return false;
  const keys = ensureArtistIndex().trackKeysById.get(trackId);
  if (!keys) return false;
  for (const key of keys) {
    if (artistKeys.has(key)) return true;
  }
  return false;
}

/** Returns an artist's tracks with liked (favorited) songs floated to the very top. */
export function orderArtistTracksWithLikesFirst(
  tracks: MusicTrack[],
  favoriteIds: readonly string[]
): { liked: MusicTrack[]; rest: MusicTrack[]; combined: MusicTrack[] } {
  const rank = new Map<string, number>();
  favoriteIds.forEach((id, idx) => rank.set(id, idx));
  const liked: MusicTrack[] = [];
  const rest: MusicTrack[] = [];
  for (const t of tracks) {
    if (rank.has(t.id)) liked.push(t);
    else rest.push(t);
  }
  liked.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  return { liked, rest, combined: [...liked, ...rest] };
}
