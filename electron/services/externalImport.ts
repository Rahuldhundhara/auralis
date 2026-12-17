import { ytm } from './ytm';
import type { PlaylistImportFailure, Track } from '../../shared/types';

export interface ExternalItem {
  title: string;
  artist: string;
  index?: number;
  beforeTrackId?: string;
  afterTrackId?: string;
}

export interface ExternalMatchProgress {
  processed: number;
  total: number;
  matched: number;
  failed: number;
}

export interface MatchedExternalTrack {
  track: Track;
  index: number;
  beforeTrackId?: string;
  afterTrackId?: string;
}

export interface ExternalMatchResult {
  tracks: Track[];
  matched: MatchedExternalTrack[];
  failed: PlaylistImportFailure[];
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

export type ExternalKind = 'spotify' | 'jiosaavn';

function decodeHtml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (match, entity: string) => {
    const key = entity.toLowerCase();
    if (key === 'amp') return '&';
    if (key === 'quot') return '"';
    if (key === 'apos') return "'";
    if (key === 'lt') return '<';
    if (key === 'gt') return '>';
    if (key === 'nbsp') return ' ';
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

export function parseExternalPlaylist(input: string): { kind: ExternalKind; id: string } | null {
  const text = (input || '').trim();
  const spotify = text.match(/open\.spotify\.com\/(?:[^/]+\/)?playlist\/([A-Za-z0-9]+)/i);
  if (spotify) return { kind: 'spotify', id: spotify[1] };
  if (/open\.spotify\.com\/.*spotify:playlist:/i.test(text)) return null;
  if (/jiosaavn\.com/i.test(text)) {
    // Older links expose the numeric list id. Current share links use a
    // perma token (for example /featured/slug/TOKEN_); fetchJiosaavnPlaylist
    // resolves that token to the numeric id before paginating the API.
    const numeric =
      text.match(/playlist\/[^/?#]+\/(\d+)\b/i) ||
      text.match(/[?&]listid=(\d+)/i) ||
      text.match(/\/(\d{6,})\/?(?:[?#].*)?$/);
    if (numeric) return { kind: 'jiosaavn', id: numeric[1] };
    const token = text.match(
      /jiosaavn\.com\/(?:featured|playlist|album)\/[^/?#]+\/([A-Za-z0-9_,%~-]{6,})(?:[/?#]|$)/i,
    );
    if (token) return { kind: 'jiosaavn', id: token[1] };
  }
  return null;
}

function findSpotifyEmbeddedTrackList(node: unknown): ExternalItem[] {
  if (!node || typeof node !== 'object') return [];
  const record = node as Record<string, unknown>;
  if (Array.isArray(record.trackList)) {
    const items = (record.trackList as Array<Record<string, unknown>>)
      .map((item) => ({
        title: String(item.title || '').trim(),
        artist: String(item.subtitle || '').trim(),
      }))
      .filter((item) => item.title);
    if (items.length) return items;
  }
  for (const value of Object.values(record)) {
    const found = findSpotifyEmbeddedTrackList(value);
    if (found.length) return found;
  }
  return [];
}

// Current Spotify web-player persisted query hash for fetchPlaylist. If
// Spotify rotates it, the import fails loudly instead of silently truncating
// the playlist at the embed page's first 100 tracks.
const SPOTIFY_FETCH_PLAYLIST_HASH =
  '9d10e82a075b6d371a5a8161fc8b1b802ca55971d52bb79d127a0251a432c57e';

function spotifyArtistNames(payload: Record<string, unknown>): string {
  const candidates: unknown[] = [
    (payload.artists as { items?: unknown[] } | undefined)?.items,
    (payload.contributors as { items?: unknown[] } | undefined)?.items,
    (payload.identityTrait as { contributors?: { items?: unknown[] } } | undefined)?.contributors?.items,
    (payload.track as { artists?: { items?: unknown[] } } | undefined)?.artists?.items,
  ];
  for (const list of candidates) {
    if (!Array.isArray(list)) continue;
    const names = list
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return '';
        const record = entry as Record<string, unknown>;
        const profile = record.profile as Record<string, unknown> | undefined;
        return String(profile?.name || record.name || '').trim();
      })
      .filter(Boolean);
    if (names.length) return names.join(', ');
  }
  return '';
}

function parseSpotifyGraphqlItems(rawItems: unknown[]): ExternalItem[] {
  const out: ExternalItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    const itemV2 = record.itemV2 as { data?: Record<string, unknown> } | undefined;
    const itemV3 = record.itemV3 as { data?: Record<string, unknown> } | undefined;
    const payload = itemV2?.data || itemV3?.data;
    if (!payload) continue;
    const identity = (payload.identityTrait || {}) as Record<string, unknown>;
    const title = String(
      payload.name ||
        identity.name ||
        payload.title ||
        '',
    ).trim();
    if (!title) continue;
    const artist = spotifyArtistNames(payload) || spotifyArtistNames(identity);
    out.push({ title, artist });
  }
  return out;
}

async function spotifyFetchWithRetry(url: string, headers: Record<string, string>): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) return response;
      if (response.status !== 429 && response.status < 500) return response;
      lastError = new Error(`Spotify responded with ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error('Spotify request failed.');
}

async function fetchSpotifyCompletePlaylist(
  id: string,
  token: string,
  fallbackTitle: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<{ title: string; items: ExternalItem[] }> {
  const pageSize = 100;
  const all: ExternalItem[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  let title = fallbackTitle;
  let exhausted = false;

  for (let page = 0; page < 500 && offset < total; page++) {
    const variables = {
      uri: `spotify:playlist:${id}`,
      offset,
      limit: pageSize,
      enableWatchFeedEntrypoint: false,
      includeEpisodeContentRatingsV2: false,
    };
    const params = new URLSearchParams({
      operationName: 'fetchPlaylist',
      variables: JSON.stringify(variables),
      extensions: JSON.stringify({
        persistedQuery: { version: 1, sha256Hash: SPOTIFY_FETCH_PLAYLIST_HASH },
      }),
    });
    const response = await spotifyFetchWithRetry(
      `https://api-partner.spotify.com/pathfinder/v1/query?${params.toString()}`,
      {
        Authorization: `Bearer ${token}`,
        'User-Agent': UA,
        'App-Platform': 'WebPlayer',
        Origin: 'https://open.spotify.com',
        Referer: 'https://open.spotify.com/',
      },
    );
    if (!response.ok) {
      throw new Error(`Spotify playlist request failed (${response.status}).`);
    }
    const json = (await response.json()) as {
      data?: {
        playlistV2?: {
          __typename?: string;
          name?: string;
          content?: { totalCount?: number; items?: unknown[] };
        };
      };
    };
    const playlist = json?.data?.playlistV2;
    if (!playlist || (playlist.__typename && playlist.__typename !== 'Playlist')) {
      throw new Error('Spotify did not return that playlist.');
    }
    if (page === 0 && playlist.name) title = String(playlist.name);
    const content = playlist.content || {};
    total = Number(content.totalCount) || 0;
    const rows = Array.isArray(content.items) ? content.items : [];
    const parsed = parseSpotifyGraphqlItems(rows);
    all.push(...parsed);
    offset += rows.length;
    onProgress?.(Math.min(offset, total || offset), total || offset);
    if (!rows.length) {
      exhausted = true;
      break;
    }
    if (!total) break;
    if (offset >= total) break;
  }

  if (Number.isFinite(total) && total > 0 && (exhausted || offset < total)) {
    throw new Error(
      `Spotify returned only ${offset} of ${total} songs; refusing to import a truncated playlist.`,
    );
  }
  if (Number.isFinite(total) && total > 0 && all.length < total) {
    throw new Error(
      `Only ${all.length} of ${total} Spotify songs could be read; refusing to import a truncated playlist.`,
    );
  }
  if (!all.length) throw new Error('No songs were found in that Spotify playlist.');
  return { title, items: all };
}

export async function fetchSpotifyPlaylist(
  id: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<{ title: string; items: ExternalItem[] }> {
  const response = await fetch(`https://open.spotify.com/embed/playlist/${id}`, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('Could not open that Spotify playlist. Check the link and try again.');
  const html = await response.text();
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
  if (!match) throw new Error('That Spotify playlist page could not be read.');
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    throw new Error('That Spotify playlist page could not be read.');
  }
  const items = findSpotifyEmbeddedTrackList(data);
  if (!items.length) throw new Error('No songs were found in that Spotify playlist.');
  const pageProps = (
    (data.props as { pageProps?: Record<string, unknown> } | undefined)?.pageProps || {}
  ) as Record<string, unknown>;
  const state = (pageProps.state || {}) as Record<string, unknown>;
  const settings = (state.settings || {}) as Record<string, unknown>;
  const session = (settings.session || {}) as Record<string, unknown>;
  const token = typeof session.accessToken === 'string' ? session.accessToken : '';
  const stateData = (state.data || {}) as Record<string, unknown>;
  const entity = (stateData.entity || {}) as Record<string, unknown>;
  const title = String(entity.name || 'Spotify playlist');

  if (!token) {
    throw new Error('Could not load the complete Spotify playlist: no session token was available.');
  }
  try {
    return await fetchSpotifyCompletePlaylist(id, token, title, onProgress);
  } catch (error) {
    // Never silently fall back to the embed's 100-track preview when the
    // complete playlist could not be loaded.
    const detail = error instanceof Error ? error.message : '';
    throw new Error(
      `Could not load the complete Spotify playlist${detail ? `: ${detail}` : '.'} Please try again.`,
    );
  }
}

interface JioArtistRef {
  name?: string;
}

interface JioItem {
  title?: string;
  song?: string;
  primary_artists?: string;
  artistMap?: {
    primary_artists?: string | JioArtistRef[];
    artists?: JioArtistRef[];
  };
  more_info?: {
    artistMap?: {
      primary_artists?: string | JioArtistRef[];
      artists?: JioArtistRef[];
    };
  };
}

function jioArtist(song: JioItem): string {
  const maps = [song.more_info?.artistMap, song.artistMap];
  for (const map of maps) {
    if (!map) continue;
    const primary = map.primary_artists;
    if (typeof primary === 'string' && primary.trim()) return primary.trim();
    if (Array.isArray(primary)) {
      const names = primary.map((artist) => artist?.name).filter(Boolean);
      if (names.length) return names.join(', ');
    }
    const artists = (map.artists || []).map((artist) => artist?.name).filter(Boolean);
    if (artists.length) return artists.join(', ');
  }
  return String(song.primary_artists || '').trim().replace(/&amp;/g, '&');
}

async function resolveJiosaavnListId(id: string): Promise<string> {
  if (/^\d+$/.test(id)) return id;
  const candidates = [
    `https://www.jiosaavn.com/featured/_/${encodeURIComponent(id)}`,
    `https://www.jiosaavn.com/featured/playlist/${encodeURIComponent(id)}`,
  ];
  for (const pageUrl of candidates) {
    try {
      const response = await fetch(pageUrl, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) continue;
      const html = await response.text();
      const match =
        html.match(/"playlist"\s*:\s*\{[^{}]*?"id"\s*:\s*"(\d+)"/) ||
        html.match(/\\"playlist\\"\s*:\s*\{[^{}]*?\\"id\\"\s*:\s*\\"(\d+)\\"/) ||
        html.match(/[?&]listid=(\d+)/);
      if (match) return match[1];
    } catch {
      // Try the next canonical URL.
    }
  }
  throw new Error('Could not resolve that JioSaavn playlist link. Copy the playlist link again and retry.');
}

export async function fetchJiosaavnPlaylist(
  id: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<{ title: string; items: ExternalItem[] }> {
  const listId = await resolveJiosaavnListId(id);
  const pageSize = 50;
  const rawItems: JioItem[] = [];
  let title = 'JioSaavn playlist';
  let total = 0;

  for (let page = 1; page <= 200; page++) {
    const url =
      `https://www.jiosaavn.com/api.php?__call=playlist.getDetails&listid=${encodeURIComponent(listId)}` +
      `&p=${page}&n=${pageSize}&api_version=4&_format=json&_marker=0`;
    const response = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new Error('Could not open that JioSaavn playlist. Check the link and try again.');
    }
    const data = (await response.json()) as {
      title?: string;
      name?: string;
      list?: Array<JioItem>;
      songs?: Array<JioItem>;
      list_count?: string | number;
      count?: string | number;
      error?: { msg?: string };
    };
    if (data.error) {
      throw new Error(
        `That JioSaavn playlist could not be read${data.error.msg ? `: ${data.error.msg}` : '.'}`,
      );
    }
    if (page === 1) {
      title = String(data.title || data.name || title);
      total = Number(data.list_count ?? data.count ?? 0) || 0;
    }
    const rows = Array.isArray(data.list)
      ? data.list
      : Array.isArray(data.songs)
        ? data.songs
        : null;
    if (!rows) {
      throw new Error('That JioSaavn playlist could not be read. It may be private or removed.');
    }
    if (!rows.length) break;
    rawItems.push(...rows);
    onProgress?.(rawItems.length, total ? Math.max(total, rawItems.length) : rawItems.length);
    if (total && rawItems.length >= total) break;
  }

  if (total && rawItems.length < total) {
    throw new Error(
      `JioSaavn returned only ${rawItems.length} of ${total} songs; refusing to import a truncated playlist.`,
    );
  }
  const items = rawItems
    .map((song) => ({
      title: decodeHtml(String(song.title || song.song || '').trim()).trim(),
      artist: decodeHtml(jioArtist(song)).trim(),
    }))
    .filter((item) => item.title);
  if (!items.length) throw new Error('No songs were found in that JioSaavn playlist.');
  return { title: decodeHtml(title).trim() || 'JioSaavn playlist', items };
}

/**
 * Match every outside-service song to YouTube Music, a few at a time. No
 * fixed item cap: every source row is attempted and every failure is returned
 * separately so the import dialog can retry just those songs.
 */
export async function matchToTracks(
  items: ExternalItem[],
  onProgress?: (progress: ExternalMatchProgress) => void,
): Promise<ExternalMatchResult> {
  const found: Track[] = [];
  const matched: MatchedExternalTrack[] = [];
  const failed: PlaylistImportFailure[] = [];
  const batch = 4;
  const total = items.length;
  for (let offset = 0; offset < total; offset += batch) {
    const slice = items.slice(offset, offset + batch);
    const results = await Promise.all(
      slice.map(async (item, position) => {
        const sourceIndex = Number.isFinite(item.index) ? Number(item.index) : offset + position;
        try {
          const query = `${item.title} ${item.artist}`.trim();
          const result = await ytm.search(query, 'songs');
          const track = result.songs?.[0];
          if (track?.id) return { item, sourceIndex, track };
          return { item, sourceIndex, track: undefined as Track | undefined, reason: 'No YouTube Music match' };
        } catch {
          return { item, sourceIndex, track: undefined as Track | undefined, reason: 'Search failed' };
        }
      }),
    );
    for (const result of results) {
      if (result.track?.id) {
        found.push(result.track);
        matched.push({
          track: result.track,
          index: result.sourceIndex,
          beforeTrackId: result.item.beforeTrackId,
          afterTrackId: result.item.afterTrackId,
        });
      } else {
        failed.push({
          title: result.item.title,
          artist: result.item.artist,
          reason: result.reason || 'No YouTube Music match',
          index: result.sourceIndex,
          beforeTrackId: result.item.beforeTrackId,
          afterTrackId: result.item.afterTrackId,
        });
      }
    }
    onProgress?.({
      processed: Math.min(total, offset + slice.length),
      total,
      matched: found.length,
      failed: failed.length,
    });
  }

  // Remember the neighboring imported songs for rows still missing after the
  // retry pass. A later retry can restore the row to its original position.
  if (failed.some((item) => item.index !== undefined && !item.beforeTrackId)) {
    const orderedMatches = matched
      .filter((item) => Number.isFinite(item.index))
      .sort((a, b) => a.index - b.index);
    for (const item of failed) {
      if (item.index === undefined) continue;
      if (!item.beforeTrackId) {
        const next = orderedMatches.find((entry) => entry.index > item.index!);
        if (next) item.beforeTrackId = next.track.id;
      }
      if (!item.afterTrackId) {
        for (let index = orderedMatches.length - 1; index >= 0; index--) {
          const previous = orderedMatches[index];
          if (previous.index < item.index) {
            item.afterTrackId = previous.track.id;
            break;
          }
        }
      }
    }
  }
  return { tracks: found, matched, failed };
}
