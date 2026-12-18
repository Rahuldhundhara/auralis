import type { Track } from '@shared/types';
import { tracksFromPage } from './actions';
import { importSpotifyPlaylist, resolveSongsOnYouTube, saveImportedPlaylist, type ImportResult, type SourceSong } from './spotify';

export type ImportSource = 'spotify' | 'youtube' | 'jiosaavn';

export const IMPORT_SOURCES: Array<{ id: ImportSource; label: string; hint: string; placeholder: string }> = [
  { id: 'spotify', label: 'Spotify', hint: 'Paste a public Spotify playlist link.', placeholder: 'https://open.spotify.com/playlist/…' },
  { id: 'youtube', label: 'YouTube Music', hint: 'Paste a YouTube Music or YouTube playlist link.', placeholder: 'https://music.youtube.com/playlist?list=…' },
  { id: 'jiosaavn', label: 'JioSaavn', hint: 'Paste a JioSaavn playlist link.', placeholder: 'https://www.jiosaavn.com/featured/…' },
];

export function importSourceLabel(source: ImportSource): string {
  return IMPORT_SOURCES.find((entry) => entry.id === source)?.label || source;
}

/* ------------------------------------------------------------------ */
/* YouTube Music                                                        */
/* ------------------------------------------------------------------ */

/** Accepts music.youtube.com / youtube.com playlist links and bare list ids. */
export function youtubePlaylistId(input: string): string | undefined {
  const value = input.trim();
  const match = value.match(/[?&#]list=([A-Za-z0-9_-]{8,})/i);
  if (match) return match[1].replace(/^VL/i, '');
  const bare = value.match(/^(?:VL)?([A-Za-z0-9_-]{8,})$/i);
  return bare ? bare[1].replace(/^VL/i, '') : undefined;
}

export async function importYouTubePlaylist(
  url: string,
  onProgress?: (message: string) => void,
): Promise<ImportResult> {
  const id = youtubePlaylistId(url);
  if (!id) throw new Error('That does not look like a YouTube playlist link.');

  onProgress?.('Reading the YouTube Music playlist…');
  const page = await window.auralis.yt.playlist(id);
  const seen = new Set<string>();
  const tracks: Track[] = [];
  const add = (track: Track) => {
    if (!track?.id || seen.has(track.id)) return;
    seen.add(track.id);
    tracks.push(track);
  };
  for (const track of tracksFromPage(page)) add(track);

  let continuation = page.continuation;
  let pages = 0;
  let emptyPages = 0;
  while (continuation && pages < 25) {
    const token = continuation;
    const next = await window.auralis.yt.detailContinuation(token);
    const before = tracks.length;
    for (const track of next.tracks) add(track);
    pages += 1;
    emptyPages = tracks.length > before ? 0 : emptyPages + 1;
    onProgress?.(`Reading playlist… ${tracks.length} songs`);
    if (next.continuation === token || emptyPages >= 2) break;
    continuation = next.continuation;
  }
  if (!tracks.length) throw new Error('That playlist has no songs to copy.');

  const name = page.header?.title?.trim() || 'YouTube playlist';
  return saveImportedPlaylist(name, tracks, tracks.length, 'Copied from YouTube Music', `youtube:${id}`, onProgress);
}

/* ------------------------------------------------------------------ */
/* JioSaavn                                                             */
/* ------------------------------------------------------------------ */

// saavn.dev was suspended after a DMCA notice; the maintained public mirrors
// are used instead. Any host returning a valid playlist envelope wins.
const SAAVN_ENDPOINTS = [
  'https://saavnx.vercel.app/api/playlists',
  'https://saavn.sumit.co/api/playlists',
];

/** Accepts jiosaavn.com/saavn.me links with an id in the path or query string. */
export function jiosaavnPlaylistId(input: string): string | undefined {
  const value = input.trim();
  const query = value.match(/[?&]id=([A-Za-z0-9_-]{3,})/i);
  if (query) return query[1];
  const parts = value.split(/[?#]/)[0].split('/').filter(Boolean);
  const last = parts[parts.length - 1];
  return last && /^[A-Za-z0-9_-]{3,}$/.test(last) ? last : undefined;
}

async function fetchSaavnPage(id: string, page: number, limit: number): Promise<any> {
  let lastError: any;
  for (const endpoint of SAAVN_ENDPOINTS) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(`${endpoint}?id=${encodeURIComponent(id)}&page=${page}&limit=${limit}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`JioSaavn returned ${response.status}. Check the link and try again.`);
      const body = await response.json();
      if (!body?.success || !body?.data) throw new Error('JioSaavn did not return that playlist.');
      return body.data;
    } catch (error: any) {
      lastError = error;
    } finally {
      window.clearTimeout(timer);
    }
  }
  throw new Error(lastError?.message || 'Could not reach JioSaavn. Check your connection and try again.');
}

function saavnArtist(song: any): string {
  const groups = song?.artists;
  const list = Array.isArray(groups?.primary) && groups.primary.length
    ? groups.primary
    : Array.isArray(groups?.all)
      ? groups.all
      : [];
  if (list.length) {
    return list.map((artist: any) => String(artist?.name || artist?.title || '').trim()).filter(Boolean).join(', ');
  }
  if (typeof song?.artist === 'string') return song.artist;
  return song?.subtitle ? String(song.subtitle).split(',')[0].trim() : '';
}

export async function importJiosaavnPlaylist(
  url: string,
  onProgress?: (message: string) => void,
): Promise<ImportResult> {
  const id = jiosaavnPlaylistId(url);
  if (!id) throw new Error('That does not look like a JioSaavn playlist link.');

  onProgress?.('Reading the JioSaavn playlist…');
  const songs: SourceSong[] = [];
  const seen = new Set<string>();
  let name = 'JioSaavn playlist';
  const limit = 50;
  let emptyPages = 0;
  // Hosts differ on whether `page` is 0- or 1-based and cap a page at 50 songs.
  // Allow one repeated page before deciding the playlist is exhausted.
  for (let page = 0; page < 24; page += 1) {
    const data = await fetchSaavnPage(id, page, limit);
    if (page === 0) name = String(data.name || data.title || 'JioSaavn playlist').trim();
    const list = Array.isArray(data.songs) ? data.songs : [];
    let added = 0;
    for (const item of list) {
      const title = String(item?.name || item?.title || '').trim();
      if (!title) continue;
      const artist = saavnArtist(item);
      const key = `${title.toLowerCase()}::${artist.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      songs.push({ title, artist });
      added += 1;
    }
    onProgress?.(`Reading playlist… ${songs.length} songs`);
    if (!list.length) break;
    emptyPages = added === 0 ? emptyPages + 1 : 0;
    if (emptyPages >= 2) break;
    // The free API is rate limited; keep pagination gentle.
    await new Promise((resolve) => window.setTimeout(resolve, 250));
  }
  if (!songs.length) throw new Error('That playlist has no songs to copy.');

  const tracks = await resolveSongsOnYouTube(songs, onProgress);
  return saveImportedPlaylist(name, tracks, songs.length, 'Copied from JioSaavn', `jiosaavn:${id}`, onProgress);
}

/* ------------------------------------------------------------------ */
/* Unified entry point                                                  */
/* ------------------------------------------------------------------ */

export function importPlaylistFromSource(
  source: ImportSource,
  url: string,
  onProgress?: (message: string) => void,
): Promise<ImportResult> {
  if (source === 'youtube') return importYouTubePlaylist(url, onProgress);
  if (source === 'jiosaavn') return importJiosaavnPlaylist(url, onProgress);
  return importSpotifyPlaylist(url, onProgress);
}
