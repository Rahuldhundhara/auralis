import type { Card, Shelf, TasteArtist, Track } from '@shared/types';
import { tracksFromPage } from './actions';
import { useAppStore } from '../stores/app';
import { useAuthStore } from '../stores/auth';

const ROTATION_MS = 2 * 60_000;
const POOL_TTL = 30 * 60_000;

function cacheKey(prefix: string): string {
  return `${prefix}:${useAuthStore.getState().user?.uid || 'anon'}`;
}

function rotationBucket(): number {
  return Math.floor(Date.now() / ROTATION_MS);
}

export interface TasteProfile {
  artists: TasteArtist[];
  languages: string[];
  genres: string[];
}

interface ScoredArtist {
  name: string;
  score: number;
  thumbnail?: string;
  id?: string;
}

function addArtist(map: Map<string, ScoredArtist>, name: string, score: number, meta?: Partial<ScoredArtist>) {
  const key = name.trim().toLowerCase();
  if (!key) return;
  const existing = map.get(key);
  if (existing) {
    existing.score += score;
    if (!existing.thumbnail && meta?.thumbnail) existing.thumbnail = meta.thumbnail;
    if (!existing.id && meta?.id) existing.id = meta.id;
    return;
  }
  map.set(key, { name: name.trim(), score, thumbnail: meta?.thumbnail, id: meta?.id });
}

/** Builds a taste profile from onboarding choices plus real listening signals. */
export function currentTasteProfile(): TasteProfile {
  const state = useAppStore.getState();
  const settings = state.settings;
  const library = state.library;
  const scored = new Map<string, ScoredArtist>();

  for (const artist of settings.tasteArtists || []) addArtist(scored, artist.name, 10, artist);
  for (const artist of library.savedArtists || []) addArtist(scored, artist.title, 6, { id: artist.browseId || artist.id, thumbnail: artist.thumbnail });
  for (const track of library.liked || []) {
    for (const artist of track.artists || []) addArtist(scored, artist.name, 5, { id: artist.id });
  }
  library.recent.slice(0, 40).forEach((track, index) => {
    const weight = Math.max(1, 4 - Math.floor(index / 10));
    for (const artist of track.artists || []) addArtist(scored, artist.name, weight, { id: artist.id, thumbnail: track.thumbnail });
  });
  // Created and imported playlists are a strong taste signal too. Bound the
  // work so a huge playlist collection cannot stall the Home page.
  for (const playlist of (library.playlists || []).slice(0, 12)) {
    for (const track of (playlist.tracks || []).slice(0, 80)) {
      for (const artist of track.artists || []) {
        addArtist(scored, artist.name, 3, { id: artist.id, thumbnail: track.thumbnail });
      }
    }
  }
  library.events.slice(0, 300).forEach((event) => {
    const weight = event.completed ? 2 : 1;
    for (const name of String(event.artist || '').split(/[,;&]/)) addArtist(scored, name, weight);
  });

  const artists = [...scored.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map<TasteArtist>((artist) => ({
      id: artist.id || artist.name,
      name: artist.name,
      thumbnail: artist.thumbnail,
    }));
  return {
    artists,
    languages: settings.tasteLanguages || [],
    genres: settings.tasteGenres || [],
  };
}

function trackToCard(track: Track, index: number): Card {
  return {
    type: track.type === 'video' || track.type === 'episode' ? track.type : 'song',
    id: track.id,
    title: track.title,
    subtitle: (track.artists || []).map((artist) => artist.name).join(', '),
    thumbnail: track.thumbnail,
    track,
    explicit: track.explicit,
    round: false,
    ...(index >= 0 ? {} : {}),
  };
}

/**
 * Coarse signature for the *discovered* track pool. The rotation bucket is
 * only part of the shelf signature: the pool is reused for 30 minutes while
 * the visible shelves are reshuffled every rotation.
 */
function profileSignature(profile: TasteProfile, withRotation: boolean): string {
  const library = useAppStore.getState().library;
  return JSON.stringify({
    artists: profile.artists.slice(0, 6).map((artist) => artist.id || artist.name).sort(),
    languages: profile.languages,
    genres: profile.genres,
    liked: Math.floor(library.liked.length / 5),
    recent: Math.floor(library.recent.length / 10),
    playlists: (library.playlists || []).slice(0, 12).map((playlist) => `${playlist.id}:${playlist.tracks.length}:${playlist.updatedAt}`),
    rotation: withRotation ? rotationBucket() : 0,
  });
}

function readJson<T>(key: string, signature: string, ttl: number): T | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { at: number; signature: string; value: T };
    if (Date.now() - parsed.at > ttl || parsed.signature !== signature) return undefined;
    return parsed.value;
  } catch {
    return undefined;
  }
}

function writeJson(key: string, signature: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), signature, value }));
  } catch {
    // best effort
  }
}

function readCache(profile: TasteProfile): Shelf[] | undefined {
  const value = readJson<Shelf[]>(cacheKey('auralis.recommendations.v1'), profileSignature(profile, true), ROTATION_MS * 2);
  return Array.isArray(value) ? value : undefined;
}

function writeCache(profile: TasteProfile, shelves: Shelf[]) {
  writeJson(cacheKey('auralis.recommendations.v1'), profileSignature(profile, true), shelves);
}

function readPool(profile: TasteProfile): Track[] | undefined {
  const value = readJson<Track[]>(cacheKey('auralis.recommendation-pool.v1'), profileSignature(profile, false), POOL_TTL);
  return Array.isArray(value) ? value : undefined;
}

function writePool(profile: TasteProfile, tracks: Track[]) {
  writeJson(cacheKey('auralis.recommendation-pool.v1'), profileSignature(profile, false), tracks);
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Stable within a rotation, different on the next one — no jumpy re-renders. */
function seededShuffle<T>(items: T[], seed: string): T[] {
  const output = [...items];
  let state = hashString(seed) || 1;
  const random = () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  for (let index = output.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [output[index], output[swap]] = [output[swap], output[index]];
  }
  return output;
}

function ownPlaylistTracks(): Track[] {
  const library = useAppStore.getState().library;
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const playlist of [...(library.playlists || [])].sort((a, b) => b.updatedAt - a.updatedAt)) {
    for (const track of playlist.tracks || []) {
      if (!track?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
    }
  }
  return tracks;
}

async function buildPool(profile: TasteProfile): Promise<Track[]> {
  const seeds = profile.artists.filter((artist) => artist.id && artist.id !== artist.name).slice(0, 5);
  const pages = await Promise.allSettled(seeds.map((artist) => window.auralis.yt.artist(artist.id)));
  const seen = new Set<string>();
  const tracks: Track[] = [];
  const add = (track: Track) => {
    if (!track?.id || seen.has(track.id)) return;
    seen.add(track.id);
    tracks.push(track);
  };

  for (const entry of pages) {
    if (entry.status !== 'fulfilled') continue;
    for (const track of tracksFromPage(entry.value)) add(track);
  }

  if (tracks.length < 6 && profile.languages.length) {
    const searches = await Promise.allSettled(
      profile.languages.slice(0, 2).map((language) => window.auralis.yt.search(`${language} hits`, 'songs')),
    );
    for (const entry of searches) {
      if (entry.status !== 'fulfilled') continue;
      for (const track of entry.value.songs || []) add(track);
    }
  }

  // The listener's own music always takes part in the mix: imported/created
  // playlists first, then recent plays and liked songs.
  const library = useAppStore.getState().library;
  for (const track of ownPlaylistTracks()) add(track);
  for (const track of library.recent.slice(0, 40)) add(track);
  for (const track of library.liked) add(track);
  return tracks;
}

/** Builds real Home shelves from taste, recent plays and the user's playlists. */
export async function personalizedShelves(profile: TasteProfile): Promise<Shelf[]> {
  const cached = readCache(profile);
  if (cached) return cached;

  const uid = useAuthStore.getState().user?.uid || 'anon';
  const seed = `${uid}:${rotationBucket()}`;
  let tracks = readPool(profile);
  if (!tracks || tracks.length < 4) {
    tracks = await buildPool(profile);
    if (tracks.length >= 4) writePool(profile, tracks);
  }
  if (tracks.length < 4) return [];

  const shuffled = seededShuffle(tracks, seed);
  const shelves: Shelf[] = [
    {
      title: 'Made for you',
      items: shuffled.slice(0, 24).map((track, index) => trackToCard(track, index)),
      style: 'carousel',
    },
  ];

  const own = seededShuffle(ownPlaylistTracks(), `${seed}:playlists`);
  if (own.length >= 4) {
    shelves.push({
      title: 'From your playlists',
      items: own.slice(0, 24).map((track, index) => trackToCard(track, index)),
      style: 'carousel',
    });
  }

  const artists = seededShuffle(profile.artists.filter((artist) => artist.thumbnail), `${seed}:artists`)
    .slice(0, 14)
    .map<Card>((artist) => ({
      type: 'artist',
      id: artist.id,
      title: artist.name,
      subtitle: 'Artist',
      thumbnail: artist.thumbnail,
      browseId: artist.id,
      round: true,
    }));
  if (artists.length >= 3) {
    shelves.push({ title: 'Your artists', items: artists, style: 'carousel' });
  }

  writeCache(profile, shelves);
  return shelves;
}

export function clearRecommendationCache() {
  try {
    const prefix = 'auralis.recommendation';
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix)) localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}
