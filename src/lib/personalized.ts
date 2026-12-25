import type { ArtistRef, Card, PersonalizationPreferences, SearchResults, Track } from '@shared/types';
import { trackLanguage } from './taste';

const PAGE_LIMIT = 6;
const ALBUM_LIMIT = 12;
const TRACK_LIMIT = 40;

/* Home is the most-visited page. Cache parsed results briefly instead of
   re-searching on every navigation, but let them expire so trending/taste
   suggestions keep following what is actually hot right now. */
const CACHE_TTL = 15 * 60_000;
const artistCardCache = new Map<string, { at: number; value: Card[] }>();
const similarArtistCache = new Map<string, { at: number; value: Card[] }>();
const trendingTrackCache = new Map<string, { at: number; value: Track[] }>();
const personalizedTrackCache = new Map<string, { at: number; value: Track[] }>();
const personalizedAlbumCache = new Map<string, { at: number; value: Card[] }>();
const artistCardPending = new Map<string, Promise<Card[]>>();
const similarArtistPending = new Map<string, Promise<Card[]>>();
const trendingTrackPending = new Map<string, Promise<Track[]>>();
const personalizedTrackPending = new Map<string, Promise<Track[]>>();
const personalizedAlbumPending = new Map<string, Promise<Card[]>>();

function withPending<T>(
  pending: Map<string, Promise<T>>,
  key: string,
  loader: () => Promise<T>,
): Promise<T> {
  const existing = pending.get(key);
  if (existing) return existing;
  const request = loader().finally(() => {
    if (pending.get(key) === request) pending.delete(key);
  });
  pending.set(key, request);
  return request;
}

type PreferencesHint = Pick<
  PersonalizationPreferences,
  'preferredGenres' | 'preferredLanguages' | 'favoriteArtists'
>;

interface LanguageHint {
  query: string;
  aliases: string[];
}

const LANGUAGE_HINTS: Record<string, LanguageHint> = {
  en: { query: 'english', aliases: ['english'] },
  hi: { query: 'hindi', aliases: ['hindi', 'bollywood'] },
  pa: { query: 'punjabi', aliases: ['punjabi', 'bhangra'] },
  ta: { query: 'tamil', aliases: ['tamil', 'kollywood'] },
  te: { query: 'telugu', aliases: ['telugu', 'tollywood'] },
  es: { query: 'spanish', aliases: ['spanish', 'latin', 'reggaeton'] },
  fr: { query: 'french', aliases: ['french', 'francais', 'français'] },
  de: { query: 'german', aliases: ['german', 'deutsch'] },
  ja: { query: 'japanese', aliases: ['japanese', 'j-pop', 'anime'] },
  ko: { query: 'korean', aliases: ['korean', 'k-pop'] },
  pt: { query: 'portuguese', aliases: ['portuguese', 'brazilian', 'português'] },
  ar: { query: 'arabic', aliases: ['arabic', 'عربي'] },
  zh: { query: 'chinese', aliases: ['chinese', 'mandarin', 'c-pop', '中文'] },
  ru: { query: 'russian', aliases: ['russian', 'русский'] },
  id: { query: 'indonesian', aliases: ['indonesian', 'indo'] },
  tr: { query: 'turkish', aliases: ['turkish', 'türkçe'] },
};

function languageHint(codeOrName: string): LanguageHint {
  const direct = LANGUAGE_HINTS[codeOrName];
  if (direct) return direct;
  const lower = codeOrName.toLowerCase();
  for (const hint of Object.values(LANGUAGE_HINTS)) {
    if (hint.query === lower || hint.aliases.includes(lower)) return hint;
  }
  return { query: codeOrName, aliases: [lower] };
}

export function languageQueryName(codeOrName: string): string {
  return languageHint(codeOrName).query;
}

function readCache<T>(map: Map<string, { at: number; value: T }>, key: string): T | undefined {
  const entry = map.get(key);
  if (!entry || Date.now() - entry.at >= CACHE_TTL) {
    if (entry) map.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeCache<T>(map: Map<string, { at: number; value: T }>, key: string, value: T): T {
  map.set(key, { at: Date.now(), value });
  return value;
}

function normalize(text: string): string {
  return (text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

function artistNames(track: { artists?: ArtistRef[] }): string[] {
  return (track.artists || []).map((artist) => artist.name || '').filter(Boolean);
}

function textPreferenceScore(haystack: string, prefs: PreferencesHint): number {
  const text = normalize(haystack);
  if (!text) return 0;
  let score = 0;
  for (const artist of prefs.favoriteArtists || []) {
    const name = normalize(artist.name || '');
    if (name && text.includes(name)) score += 8;
  }
  for (const genre of prefs.preferredGenres || []) {
    const value = normalize(genre);
    if (value && text.includes(value)) score += 3;
  }
  for (const language of prefs.preferredLanguages || []) {
    const hint = languageHint(language);
    if (hint.aliases.some((alias) => text.includes(normalize(alias)))) score += 3;
  }
  return score;
}

function trackPreferenceScore(track: Track, prefs: PreferencesHint): number {
  const haystack = [
    track.title || '',
    ...artistNames(track),
    track.album?.name || '',
  ].join(' ');
  let score = textPreferenceScore(haystack, prefs);
  const detected = trackLanguage(track);
  if (detected) {
    for (const language of prefs.preferredLanguages || []) {
      if (languageHint(language).aliases.includes(detected)) {
        score += 4;
        break;
      }
    }
  }
  return score;
}

function cardPreferenceScore(card: Card, prefs: PreferencesHint): number {
  return textPreferenceScore(
    [card.title || '', card.subtitle || '', ...artistNames(card)].join(' '),
    prefs,
  );
}

function hasPreferences(prefs?: Partial<PreferencesHint> | null): prefs is PreferencesHint {
  return Boolean(
    prefs &&
      ((prefs.favoriteArtists?.length || 0) > 0 ||
        (prefs.preferredGenres?.length || 0) > 0 ||
        (prefs.preferredLanguages?.length || 0) > 0),
  );
}

function sortTracksForHint(tracks: Track[], prefs: PreferencesHint): Track[] {
  return tracks
    .map((track, index) => ({ track, index, score: trackPreferenceScore(track, prefs) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.track);
}

function sortCardsForHint(cards: Card[], prefs: PreferencesHint): Card[] {
  return cards
    .map((card, index) => ({ card, index, score: cardPreferenceScore(card, prefs) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.card);
}

/** Stable preference-aware ordering for explicit search results. */
export function sortTracksByPreference(tracks: Track[], prefs: Partial<PreferencesHint> | null | undefined): Track[] {
  return hasPreferences(prefs) ? sortTracksForHint(tracks, prefs) : tracks;
}

export function sortCardsByPreference(cards: Card[], prefs: Partial<PreferencesHint> | null | undefined): Card[] {
  return hasPreferences(prefs) ? sortCardsForHint(cards, prefs) : cards;
}

export function preferenceScoreMap(prefs: PreferencesHint): {
  track: (track: Track) => number;
  card: (card: Card) => number;
} {
  return {
    track: (track) => trackPreferenceScore(track, prefs),
    card: (card) => cardPreferenceScore(card, prefs),
  };
}

function artistCard(card: Card): Card {
  return {
    type: 'artist' as const,
    id: card.browseId || card.id,
    title: card.title,
    thumbnail: card.thumbnail,
    round: true,
    artists: card.artists,
  };
}

export function trackCard(track: Track, badge?: string): Card {
  return {
    type: 'song' as const,
    id: track.id,
    title: track.title,
    subtitle: track.artists.map((artist) => artist.name).join(', '),
    thumbnail: track.thumbnail,
    artists: track.artists,
    track,
    ...(badge ? { badge } : {}),
  };
}

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!item.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

interface QueryGroup {
  /** Artist-first interleaving keeps every preference type represented. */
  artists: string[];
  languages: string[];
  genres: string[];
}

/**
 * Interleave one query per preference category, then merge their result
 * lists round-robin so favorite artists, languages and genres all contribute
 * to the final shelf rather than one query drowning out the others.
 */
function mergeRoundRobin<T extends { id: string }>(groups: T[][], limit: number): T[] {
  const result: T[] = [];
  const seen = new Set<string>();
  let depth = 0;
  let more = true;
  while (result.length < limit && more) {
    more = false;
    for (const group of groups) {
      if (depth >= group.length) continue;
      more = true;
      const item = group[depth];
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      result.push(item);
      if (result.length >= limit) break;
    }
    depth += 1;
  }
  return result;
}

function buildQueryGroups(
  genres: string[],
  favoriteArtists: ArtistRef[],
  languages: string[] = [],
  {
    artistQuery,
    languageQuery,
    genreQuery,
    maxArtists = 4,
    maxLanguages = 3,
    maxGenres = 4,
  }: {
    artistQuery?: (artist: ArtistRef) => string | null;
    languageQuery?: (language: string) => string | null;
    genreQuery?: (genre: string) => string | null;
    maxArtists?: number;
    maxLanguages?: number;
    maxGenres?: number;
  } = {},
): QueryGroup {
  const artists = favoriteArtists
    .filter((artist) => artist?.name)
    .slice(0, maxArtists)
    .map((artist) => artistQuery?.(artist) ?? artist.name)
    .filter((query): query is string => Boolean(query));
  const languageList = languages
    .filter(Boolean)
    .slice(0, maxLanguages)
    .map((language) => languageQuery?.(language) ?? languageQueryName(language))
    .filter((query): query is string => Boolean(query));
  const genreList = genres
    .filter(Boolean)
    .slice(0, maxGenres)
    .map((genre) => genreQuery?.(genre) ?? genre)
    .filter((query): query is string => Boolean(query));

  // Interleave categories: artist, language, genre, artist, language, …
  const limit = Math.max(artists.length, languageList.length, genreList.length);
  const orderedArtists: string[] = [];
  const orderedLanguages: string[] = [];
  const orderedGenres: string[] = [];
  for (let index = 0; index < limit; index += 1) {
    if (artists[index]) orderedArtists.push(artists[index]);
    if (languageList[index]) orderedLanguages.push(languageList[index]);
    if (genreList[index]) orderedGenres.push(genreList[index]);
  }
  return { artists: orderedArtists, languages: orderedLanguages, genres: orderedGenres };
}

function orderedQueries(groups: QueryGroup): string[] {
  const limit = Math.max(groups.artists.length, groups.languages.length, groups.genres.length);
  const queries: string[] = [];
  for (let index = 0; index < limit; index += 1) {
    if (groups.artists[index]) queries.push(groups.artists[index]);
    if (groups.languages[index]) queries.push(groups.languages[index]);
    if (groups.genres[index]) queries.push(groups.genres[index]);
  }
  return queries;
}

/**
 * Fetch the favorite artists as browseable cards, resolving a thumbnail and
 * browse id for each via a real artist search.
 */
export async function fetchPersonalizedArtists(favoriteArtists: ArtistRef[]): Promise<Card[]> {
  if (!favoriteArtists.length) return [];
  const key = favoriteArtists
    .map((artist) => `${artist.id || ''}:${artist.name}:${artist.thumbnail || ''}`)
    .join('|');
  const cached = readCache(artistCardCache, key);
  if (cached) return cached;

  const needsLookup = favoriteArtists.filter(
    (artist) => artist.name && (!artist.id || !artist.thumbnail),
  );
  if (!needsLookup.length) {
    const directCards = favoriteArtists
      .filter((artist) => Boolean(artist.id))
      .map((artist): Card => ({
        type: 'artist',
        id: artist.id as string,
        browseId: artist.id,
        title: artist.name,
        thumbnail: artist.thumbnail,
        round: true,
      }));
    return writeCache(artistCardCache, key, directCards.slice(0, PAGE_LIMIT));
  }

  return withPending(artistCardPending, key, async () => {
  const resolved = new Map<string, { id?: string; thumbnail?: string }>();
  await Promise.all(
    favoriteArtists
      .filter((artist) => artist.name)
      .map(async (artist) => {
        // Already complete selections skip the network entirely.
        if (artist.id && artist.thumbnail) return;
        try {
          const results = (await window.auralis.yt.search(artist.name, 'artists')) as SearchResults;
          const match =
            results.artists.find((card) => artist.id && card.id === artist.id) ||
            results.artists.find(
              (card) =>
                (card.title || '').trim().toLowerCase() === artist.name.trim().toLowerCase(),
            ) ||
            results.artists[0];
          resolved.set(artist.name, {
            id: match?.browseId || match?.id || artist.id,
            thumbnail: match?.thumbnail,
          });
        } catch {
          if (artist.id) {
            // Last resort: the artist page header carries the same real artwork.
            try {
              const page = await window.auralis.yt.artist(artist.id);
              resolved.set(artist.name, { id: artist.id, thumbnail: page.header?.thumbnail });
            } catch {
              resolved.set(artist.name, { id: artist.id, thumbnail: artist.thumbnail });
            }
          }
        }
      }),
  );
  const cards = favoriteArtists
    .map((artist): Card | null => {
      const found = resolved.get(artist.name);
      const id = artist.id || found?.id;
      if (!id) return null;
      return {
        type: 'artist',
        id,
        browseId: id,
        title: artist.name,
        thumbnail: artist.thumbnail || found?.thumbnail,
        round: true,
      };
    })
    .filter((card): card is Card => Boolean(card));
  return writeCache(artistCardCache, key, cards.slice(0, PAGE_LIMIT));
  });
}

/**
 * Fetch tracks based on the selected genres, favorite artists and languages
 * using real search results. Returns a de-duplicated, deterministic track list.
 */
export async function fetchPersonalizedTracks(
  genres: string[],
  favoriteArtists: ArtistRef[],
  languages: string[] = [],
): Promise<Track[]> {
  const queries = buildQueryGroups(genres, favoriteArtists, languages, {
    maxArtists: 4,
    maxLanguages: 3,
    maxGenres: 4,
  });
  const allQueries = orderedQueries(queries);
  if (!allQueries.length) return [];

  const cacheKey = allQueries.join('|');
  const cached = readCache(personalizedTrackCache, cacheKey);
  if (cached) return cached;

  return withPending(personalizedTrackPending, cacheKey, async () => {
  const hint: PreferencesHint = {
    preferredGenres: genres,
    preferredLanguages: languages,
    favoriteArtists,
  };
  const groups: Track[][] = await Promise.all(
    allQueries.map(async (query) => {
      try {
        const results = (await window.auralis.yt.search(query, 'songs')) as SearchResults;
        return sortTracksForHint(results.songs || [], hint);
      } catch {
        return [];
      }
    }),
  );
  const result = mergeRoundRobin(groups, TRACK_LIMIT);
  return writeCache(personalizedTrackCache, cacheKey, result);
  });
}

/**
 * Find similar/related artists for the selected genres, languages and
 * favorite artists. Excludes artists already marked as favorites.
 */
export async function fetchSimilarArtists(
  genres: string[],
  favoriteArtists: ArtistRef[],
  languages: string[] = [],
): Promise<Card[]> {
  const favoriteIds = new Set(favoriteArtists.map((artist) => artist.id).filter(Boolean));
  const favoriteNames = new Set(favoriteArtists.map((artist) => normalize(artist.name)));
  const groups = buildQueryGroups(genres, favoriteArtists, languages, {
    languageQuery: (language) => `${languageQueryName(language)} artists`,
    maxArtists: 3,
    maxLanguages: 2,
    maxGenres: 4,
  });
  const queries = orderedQueries(groups);
  if (!queries.length) return [];
  const key = queries.join('|');
  const cached = readCache(similarArtistCache, key);
  if (cached) return cached;

  return withPending(similarArtistPending, key, async () => {
  const results = await Promise.all(
    queries.map(async (query) => {
      try {
        const response = (await window.auralis.yt.search(query, 'artists')) as SearchResults;
        return (response.artists || []).filter((card) => {
          if (!card.id || favoriteIds.has(card.id)) return false;
          return !favoriteNames.has(normalize(card.title || ''));
        });
      } catch {
        return [];
      }
    }),
  );
  const result = mergeRoundRobin(
    results.map((cards) => cards.map((card) => ({ ...card, id: card.id || card.browseId || card.title }))),
    PAGE_LIMIT,
  ).map((card) => artistCard(card));
  return writeCache(similarArtistCache, key, result);
  });
}

/**
 * Get trending tracks for the selected genres/artists/languages using real
 * search results.
 */
export async function fetchTrendingInGenres(genres: string[], languages: string[] = []): Promise<Track[]> {
  const groups = buildQueryGroups(
    genres,
    [],
    languages,
    {
      genreQuery: (genre) => `${genre} top tracks`,
      languageQuery: (language) => `${languageQueryName(language)} top songs`,
      maxLanguages: 2,
      maxGenres: 4,
    },
  );
  const queries = orderedQueries(groups);
  if (!queries.length) return [];
  const key = queries.join('|');
  const cached = readCache(trendingTrackCache, key);
  if (cached) return cached;
  return withPending(trendingTrackPending, key, async () => {
  const hint: PreferencesHint = {
    preferredGenres: genres,
    preferredLanguages: languages,
    favoriteArtists: [],
  };
  const results = await Promise.all(
    queries.map(async (query) => {
      try {
        const response = (await window.auralis.yt.search(query, 'songs')) as SearchResults;
        return sortTracksForHint(response.songs || [], hint);
      } catch {
        return [];
      }
    }),
  );
  const result = mergeRoundRobin(results, TRACK_LIMIT);
  return writeCache(trendingTrackCache, key, result);
  });
}

/**
 * Real new-release / album search results prioritized for the listener's
 * favorite artists, languages and genres. Used by Home and Explore.
 */
export async function fetchPersonalizedAlbums(
  genres: string[],
  favoriteArtists: ArtistRef[],
  languages: string[] = [],
): Promise<Card[]> {
  const groups = buildQueryGroups(genres, favoriteArtists, languages, {
    artistQuery: (artist) => `${artist.name} album`,
    languageQuery: (language) => `${languageQueryName(language)} new albums`,
    genreQuery: (genre) => `${genre} new albums`,
    maxArtists: 4,
    maxLanguages: 2,
    maxGenres: 3,
  });
  const queries = orderedQueries(groups);
  if (!queries.length) return [];
  const key = queries.join('|');
  const cached = readCache(personalizedAlbumCache, key);
  if (cached) return cached;

  return withPending(personalizedAlbumPending, key, async () => {
  const hint: PreferencesHint = {
    preferredGenres: genres,
    preferredLanguages: languages,
    favoriteArtists,
  };
  const results = await Promise.all(
    queries.map(async (query) => {
      try {
        const response = (await window.auralis.yt.search(query, 'albums')) as SearchResults;
        return sortCardsForHint(response.albums || [], hint);
      } catch {
        return [];
      }
    }),
  );
  const result = mergeRoundRobin(results, ALBUM_LIMIT);
  return writeCache(personalizedAlbumCache, key, result);
  });
}

export { PAGE_LIMIT, TRACK_LIMIT };
