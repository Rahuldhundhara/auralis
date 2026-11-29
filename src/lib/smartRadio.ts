import type { Track } from '@shared/types';
import { tracksFromPage } from './actions';
import { currentTasteProfile } from './recommendations';
import { useAppStore } from '../stores/app';

const CACHE_KEY = 'auralis.smartRadio.v1';
const CACHE_TTL = 15 * 60_000;
const MAX_POOL = 60;

const STOP_WORDS = new Set([
  'from', 'with', 'feat', 'this', 'that', 'your', 'the', 'and', 'for', 'you', 'are',
  'not', 'but', 'have', 'into', 'its', 'one', 'all', 'out', 'get', 'song', 'official',
]);

interface CachedPool {
  at: number;
  signature: string;
  tracks: Track[];
}

function currentSignature(): string {
  return currentTasteProfile().artists
    .filter((artist) => artist.id && artist.id !== artist.name)
    .slice(0, 4)
    .map((artist) => artist.id)
    .join('|');
}

function readPool(signature: string): Track[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CachedPool;
    if (parsed.signature !== signature || Date.now() - parsed.at > CACHE_TTL) return [];
    return Array.isArray(parsed.tracks) ? parsed.tracks : [];
  } catch {
    return [];
  }
}

function writePool(tracks: Track[], signature: string) {
  try {
    const entry: CachedPool = { at: Date.now(), signature, tracks };
    localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Caching is best-effort.
  }
}

function artistKey(name?: string): string {
  return (name || '').trim().toLowerCase();
}

function artistNames(track: Track | undefined): string[] {
  return (track?.artists || []).map((artist) => artistKey(artist?.name)).filter(Boolean);
}

function titleWords(title?: string): string[] {
  return (title || '')
    .toLowerCase()
    .split(/\W+/)
    .filter((word) => word.length > 3 && !STOP_WORDS.has(word));
}

/** Signals that define the listener's current vibe. */
function signals() {
  const state = useAppStore.getState();
  const profile = currentTasteProfile();
  const names = new Set<string>();
  for (const artist of profile.artists) {
    const key = artistKey(artist.name);
    if (key) names.add(key);
  }
  for (const artist of state.library.savedArtists) {
    const key = artistKey(artist.title);
    if (key) names.add(key);
  }
  for (const track of state.library.liked) {
    for (const artist of track.artists || []) {
      const key = artistKey(artist.name);
      if (key) names.add(key);
    }
  }
  const recent = state.library.recent.slice(0, 25);
  const recentArtists = new Set<string>();
  for (const track of recent) {
    for (const artist of track.artists || []) {
      const key = artistKey(artist.name);
      if (key) recentArtists.add(key);
    }
  }
  return {
    names,
    recentArtists,
    artistIds: profile.artists
      .filter((artist) => artist.id && artist.id !== artist.name)
      .slice(0, 4)
      .map((artist) => artist.id),
    likedIds: new Set(state.library.liked.map((track) => track.id)),
    recentIds: new Set(recent.map((track) => track.id)),
  };
}

/**
 * Songs from the listener's chosen/saved artists. Fetched once per taste
 * change and cached, so a long radio session never refetches these pages.
 */
export async function tastePool(): Promise<Track[]> {
  const signature = currentSignature();
  const cached = readPool(signature);
  if (cached.length) return cached;
  const { artistIds } = signals();
  if (!artistIds.length) return [];
  const pages = await Promise.allSettled(artistIds.map((id) => window.auralis.yt.artist(id)));
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const page of pages) {
    if (page.status !== 'fulfilled') continue;
    for (const track of tracksFromPage(page.value)) {
      if (!track?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
    }
  }
  const pool = tracks.slice(0, MAX_POOL);
  if (pool.length) writePool(pool, signature);
  return pool;
}

/**
 * Re-rank YouTube's related songs against the song the listener actually
 * chose. The seed artist/album always wins over the onboarding taste profile,
 * because a station started from a search result must sound like that result.
 * Taste and likes are only used to fill gaps, never to hijack the queue.
 */
export function rankRadioCandidates(candidates: Track[], seed: Track | undefined, seenIds: Set<string>): Track[] {
  const state = signals();
  const poolIds = new Set(readPool(state.artistIds.join('|')).map((track) => track.id));
  const seedArtists = new Set(artistNames(seed));
  const seedAlbum = artistKey(seed?.album?.name);
  const seedWords = new Set(titleWords(seed?.title));

  const scored: {
    track: Track;
    score: number;
    order: number;
    sameSeedArtist: boolean;
  }[] = [];

  candidates.forEach((track, order) => {
    if (!track?.id || seenIds.has(track.id)) return;
    const artists = artistNames(track);
    const sameSeedArtist = artists.some((name) => seedArtists.has(name));
    const sameAlbum = Boolean(seedAlbum) && artistKey(track.album?.name) === seedAlbum;
    const sameTaste = artists.some((name) => state.names.has(name));
    const titleHit = titleWords(track.title).some((word) => seedWords.has(word));
    let score = 0;
    if (sameSeedArtist) score += 40;
    if (sameAlbum) score += 24;
    if (titleHit) score += 6;
    if (sameTaste) score += 8;
    if (state.likedIds.has(track.id)) score += 4;
    if (poolIds.has(track.id)) score += 3;
    if (state.recentIds.has(track.id)) score -= 14;
    if (seed && track.id === seed.id) score -= 1000;
    scored.push({ track, score, order, sameSeedArtist });
  });

  // If the related list has no seed artist at all, trust YouTube's own order
  // (it is usually the closest match) instead of replacing it with the taste
  // pool. We only drop songs that were just played.
  if (!seedArtists.size) {
    return scored
      .filter((entry) => !state.recentIds.has(entry.track.id) || entry.score > 0)
      .sort((a, b) => a.order - b.order)
      .map((entry) => entry.track);
  }

  const seedMatches = scored.filter((entry) => entry.sameSeedArtist);
  const related = scored.filter((entry) => !entry.sameSeedArtist && entry.score > 0);
  const neutral = scored.filter((entry) => !entry.sameSeedArtist && entry.score <= 0);

  // Same-artist songs first, then the rest of YouTube's related order. When we
  // already have enough anchored songs, neutral (unrecognised) candidates are
  // dropped instead of drifting into another genre.
  const anchoredCount = seedMatches.length + related.length;
  const tail = anchoredCount >= 8 ? [] : neutral;
  return [...seedMatches, ...related, ...tail]
    .sort((a, b) => {
      if (a.sameSeedArtist !== b.sameSeedArtist) return a.sameSeedArtist ? -1 : 1;
      return a.order - b.order;
    })
    .map((entry) => entry.track);
}
