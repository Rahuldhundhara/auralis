import type { Track } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { toast } from '../stores/ui';

export interface SpotifySong {
  title: string;
  artist: string;
  durationMs?: number;
  spotifyId?: string;
}

interface SpotifyPlaylist {
  id: string;
  name: string;
  cover?: string;
  tracks: SpotifySong[];
}

/** Accepts open.spotify.com/playlist/<id> links and spotify:playlist:<id> URIs. */
export function spotifyPlaylistId(input: string): string | undefined {
  const value = input.trim();
  const web = value.match(/open\.spotify\.com\/playlist\/([A-Za-z0-9]+)/i);
  if (web) return web[1];
  const uri = value.match(/spotify:playlist:([A-Za-z0-9]+)/i);
  return uri ? uri[1] : undefined;
}

function songFromEmbed(entry: any): SpotifySong | undefined {
  const title = String(entry?.title || '').trim();
  if (!title) return undefined;
  return {
    title,
    artist: String(entry?.subtitle || '').trim(),
    durationMs: Number(entry?.duration) || undefined,
    spotifyId: String(entry?.uri || '').split(':').pop() || undefined,
  };
}

function songFromApi(track: any): SpotifySong | undefined {
  const title = String(track?.name || '').trim();
  if (!title) return undefined;
  return {
    title,
    artist: (Array.isArray(track?.artists) ? track.artists : [])
      .map((artist: any) => String(artist?.name || '').trim())
      .filter(Boolean)
      .join(', '),
    durationMs: Number(track?.duration_ms) || undefined,
    spotifyId: track?.id ? String(track.id) : undefined,
  };
}

/**
 * Spotify's public embed page carries the playlist name, cover, first 50 songs
 * and an anonymous access token. We use that token to page through the rest of
 * the playlist; if Spotify throttles the API we still import the songs we got.
 */
export async function fetchSpotifyPlaylist(
  url: string,
  onProgress?: (message: string) => void,
): Promise<SpotifyPlaylist> {
  const id = spotifyPlaylistId(url);
  if (!id) throw new Error('That does not look like a Spotify playlist link.');

  onProgress?.('Reading the Spotify playlist…');
  const response = await fetch(`https://open.spotify.com/embed/playlist/${id}`);
  if (!response.ok) throw new Error(`Spotify returned ${response.status}. Check the link and try again.`);
  const html = await response.text();
  const nextMatch = html.match(/__NEXT_DATA__[^>]*>([\s\S]*?)<\/script>/);
  if (!nextMatch) throw new Error('Spotify did not return playlist data for that link.');
  let data: any;
  try {
    data = JSON.parse(nextMatch[1]);
  } catch {
    throw new Error('Could not read the Spotify playlist data.');
  }
  const state = data?.props?.pageProps?.state || {};
  const entity = state?.data?.entity;
  if (!entity || !Array.isArray(entity.trackList)) {
    throw new Error('This link is not a public Spotify playlist.');
  }

  const tracks: SpotifySong[] = [];
  for (const entry of entity.trackList) {
    const song = songFromEmbed(entry);
    if (song) tracks.push(song);
  }

  const token = state?.settings?.session?.accessToken;
  if (token) {
    onProgress?.('Loading the full playlist…');
    const seenIds = new Set(tracks.map((song) => song.spotifyId).filter(Boolean));
    let nextUrl: string | null =
      `https://api.spotify.com/v1/playlists/${id}/tracks?limit=100&offset=${tracks.length}` +
      `&fields=items(track(id,name,artists,duration_ms)),next,total`;

    // Spotify caps a page at 100 items, so follow `next` until it runs out.
    // 429 responses are retried with backoff instead of silently truncating.
    for (let page = 0; nextUrl && page < 200; page += 1) {
      let body: any = null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const res = await fetch(nextUrl, { headers: { Authorization: `Bearer ${token}` } });
          if (res.status === 429) {
            await new Promise((resolve) => window.setTimeout(resolve, Math.min(9000, 600 * 2 ** attempt)));
            continue;
          }
          if (!res.ok) break;
          body = await res.json();
          break;
        } catch {
          break;
        }
      }
      if (!body) break;
      const items = Array.isArray(body?.items) ? body.items : [];
      for (const item of items) {
        const song = songFromApi(item?.track);
        if (!song) continue;
        if (song.spotifyId && seenIds.has(song.spotifyId)) continue;
        if (song.spotifyId) seenIds.add(song.spotifyId);
        tracks.push(song);
      }
      onProgress?.(`Reading playlist… ${tracks.length} songs`);
      if (!body.next || items.length === 0) break;
      nextUrl = String(body.next);
    }
  }

  return {
    id,
    name: String(entity.name || entity.title || 'Spotify playlist').trim(),
    cover: entity?.coverArt?.sources?.[0]?.url || undefined,
    tracks,
  };
}

export interface SourceSong {
  title: string;
  artist: string;
}

export interface ImportResult {
  name: string;
  tracks: number;
  found: number;
}

/** Resolve title/artist pairs to playable YouTube Music tracks, keeping order. */
export async function resolveSongsOnYouTube(
  songs: SourceSong[],
  onProgress?: (message: string) => void,
): Promise<Track[]> {
  const resolved: Array<Track | undefined> = new Array(songs.length);
  let cursor = 0;
  let done = 0;
  const workers = Array.from({ length: 3 }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= songs.length) return;
      const song = songs[index];
      try {
        const queries = [
          `${song.title} ${song.artist}`.trim(),
          song.artist ? `${song.title} ${song.artist.split(',')[0].trim()}`.trim() : song.title,
          song.title,
        ];
        let match: Track | undefined;
        for (const query of queries) {
          const results = await window.auralis.yt.search(query, 'songs');
          match = (results?.songs || []).find((track) => Boolean(track?.id));
          if (match) break;
        }
        if (match) {
          // Keep the source names so the copied playlist looks the same, but
          // use the matched YouTube video id/artwork so every song can play.
          resolved[index] = {
            ...match,
            title: song.title,
            artists: song.artist
              ? song.artist.split(',').map((name) => ({ name: name.trim() })).filter((artist) => artist.name)
              : match.artists,
            source: 'youtube',
            type: 'song',
          };
        }
      } catch {
        // A single unmatched song should not fail the whole import.
      }
      done += 1;
      onProgress?.(`Matching songs ${done}/${songs.length}…`);
    }
  });
  await Promise.all(workers);
  return resolved.filter((track): track is Track => Boolean(track));
}

/** Save a resolved track list and take the user to the new playlist. */
export async function saveImportedPlaylist(
  name: string,
  tracks: Track[],
  total: number,
  description: string,
  remoteId: string,
  onProgress?: (message: string) => void,
): Promise<ImportResult> {
  if (!tracks.length) throw new Error('None of those songs could be found on YouTube Music.');
  onProgress?.('Saving the playlist…');
  const suffix = total > tracks.length ? ` (${tracks.length}/${total} songs matched)` : '';
  const created = await useAppStore.getState().importPlaylist(name, tracks, `${description}${suffix}`, remoteId);
  useNavStore.getState().navigate({ page: 'local', id: created.id });
  toast(`Copied “${created.name}” with ${tracks.length} songs.`, 'success');
  return { name: created.name, tracks: total, found: tracks.length };
}

/** Resolve every Spotify song on YouTube Music and save it as a local playlist. */
export async function importSpotifyPlaylist(
  url: string,
  onProgress?: (message: string) => void,
): Promise<ImportResult> {
  const playlist = await fetchSpotifyPlaylist(url, onProgress);
  if (!playlist.tracks.length) throw new Error('That playlist has no songs to copy.');
  const tracks = await resolveSongsOnYouTube(
    playlist.tracks.map((song) => ({ title: song.title, artist: song.artist })),
    onProgress,
  );
  return saveImportedPlaylist(
    playlist.name,
    tracks,
    playlist.tracks.length,
    'Copied from Spotify',
    `spotify:${playlist.id}`,
    onProgress,
  );
}
