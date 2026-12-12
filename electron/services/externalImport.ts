import { ytm } from './ytm';
import type { Track } from '../../shared/types';

export interface ExternalItem {
  title: string;
  artist: string;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

export type ExternalKind = 'spotify' | 'jiosaavn';

export function parseExternalPlaylist(input: string): { kind: ExternalKind; id: string } | null {
  const text = (input || '').trim();
  const spotify = text.match(/open\.spotify\.com\/(?:[^/]+\/)?playlist\/([A-Za-z0-9]+)/i);
  if (spotify) return { kind: 'spotify', id: spotify[1] };
  if (/open\.spotify\.com\/.*spotify:playlist:/i.test(text)) return null;
  if (/jiosaavn\.com/i.test(text)) {
    const match = text.match(/playlist\/[^/]+\/(\d+)\b/i) || text.match(/\/(\d{6,})\/?(?:\?.*)?$/);
    if (match) return { kind: 'jiosaavn', id: match[1] };
  }
  return null;
}

function findTrackList(node: unknown): ExternalItem[] | null {
  if (!node || typeof node !== 'object') return null;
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
    const found = findTrackList(value);
    if (found) return found;
  }
  return null;
}

export async function fetchSpotifyPlaylist(id: string): Promise<{ title: string; items: ExternalItem[] }> {
  const response = await fetch(`https://open.spotify.com/embed/playlist/${id}`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('Could not open that Spotify playlist. Check the link and try again.');
  const html = await response.text();
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
  if (!match) throw new Error('That Spotify playlist page could not be read.');
  let data: unknown;
  try {
    data = JSON.parse(match[1]);
  } catch {
    throw new Error('That Spotify playlist page could not be read.');
  }
  const items = findTrackList(data);
  if (!items?.length) throw new Error('No songs were found in that Spotify playlist.');
  let title = 'Spotify playlist';
  const raw = JSON.stringify(data);
  const nameMatch = raw.match(/"name":"([^"]+)","subtitle"/) || raw.match(/"title":"([^"]+)","tracks"/);
  if (nameMatch) title = nameMatch[1];
  return { title, items };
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
  return String(song.primary_artists || '').trim();
}

export async function fetchJiosaavnPlaylist(id: string): Promise<{ title: string; items: ExternalItem[] }> {
  const url =
    `https://www.jiosaavn.com/api.php?__call=playlist.getDetails&listid=${encodeURIComponent(id)}` +
    '&api_version=4&_format=json&_marker=0';
  const response = await fetch(url, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('Could not open that JioSaavn playlist. Check the link and try again.');
  const data = (await response.json()) as {
    title?: string;
    name?: string;
    list?: Array<JioItem>;
    songs?: Array<JioItem>;
    error?: { msg?: string };
  };
  const rawItems = Array.isArray(data.list) ? data.list : data.songs;
  if (data.error || !Array.isArray(rawItems)) {
    throw new Error('That JioSaavn playlist could not be read. It may be private or removed.');
  }
  const items = rawItems
    .map((song) => ({
      title: String(song.title || song.song || '').trim(),
      artist: jioArtist(song),
    }))
    .filter((item) => item.title);
  if (!items.length) throw new Error('No songs were found in that JioSaavn playlist.');
  return { title: String(data.title || data.name || 'JioSaavn playlist'), items };
}

/** Match outside-service songs to YouTube Music tracks, a few at a time. */
export async function matchToTracks(items: ExternalItem[], cap = 300): Promise<Track[]> {
  const wanted = items.slice(0, cap);
  const found: Track[] = [];
  const batch = 4;
  for (let index = 0; index < wanted.length; index += batch) {
    const slice = wanted.slice(index, index + batch);
    const results = await Promise.all(
      slice.map(async (item) => {
        try {
          const result = await ytm.search(`${item.title} ${item.artist}`.trim(), 'songs');
          return result.songs?.[0];
        } catch {
          return undefined;
        }
      }),
    );
    for (const track of results) {
      if (track?.id) found.push(track);
    }
  }
  return found;
}
