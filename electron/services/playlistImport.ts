import type { ImportedPlaylist, ImportedTrack } from '../../shared/types';

/**
 * Reads a public Spotify or JioSaavn playlist link and returns its track list.
 * Nothing is streamed from those services — the renderer matches each title
 * against YouTube Music, so the imported playlist is playable inside Auralis.
 */

const UA = 'Mozilla/5.0';
const MAX_TRACKS = 100;

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .trim();
}

function meta(html: string, property: string): string | undefined {
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${property}["'][^>]+content=["']([^"']+)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${property}["']`, 'i'),
    new RegExp(`<meta[^>]+name=["']${property}["'][^>]+content=["']([^"']+)["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeEntities(match[1]);
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string {
  if (typeof value === 'string') return decodeEntities(value);
  const record = asRecord(value);
  if (record && typeof record.text === 'string') return decodeEntities(record.text);
  return '';
}

function artistNames(value: unknown): string {
  if (typeof value === 'string') return decodeEntities(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        const record = asRecord(item);
        if (!record) return typeof item === 'string' ? item : '';
        return text(record.name) || text(record.title) || text(record.artist);
      })
      .filter(Boolean)
      .join(', ');
  }
  const record = asRecord(value);
  if (!record) return '';
  if (Array.isArray(record.items)) return artistNames(record.items);
  return text(record.name) || text(record.artist) || text(record.primaryArtists);
}

/** Recursively walks decoded page state looking for track-like objects. */
function collectTracks(value: unknown, source: 'spotify' | 'jiosaavn', out: ImportedTrack[], depth = 0): void {
  if (depth > 24 || out.length >= MAX_TRACKS) return;
  const record = asRecord(value);
  if (!record) {
    if (Array.isArray(value)) {
      for (const item of value) collectTracks(item, source, out, depth + 1);
    }
    return;
  }

  const title = text(record.name) || text(record.title) || text(record.song);
  const type = text(record.type);
  const uri = text(record.uri);
  const hasArtist = Boolean(record.artists || record.contributors || record.primaryArtists);
  const looksLikeTrack =
    title.length > 0 &&
    title.length < 200 &&
    (type === 'Song' ||
      type === 'song' ||
      type === 'Track' ||
      type === 'track' ||
      uri.startsWith('spotify:track:') ||
      (source === 'jiosaavn' && hasArtist)) &&
    type !== 'Playlist' &&
    type !== 'playlist' &&
    type !== 'Album' &&
    type !== 'album' &&
    type !== 'Artist' &&
    type !== 'artist';

  if (looksLikeTrack) {
    const artists = artistNames(record.artists || record.contributors || record.primaryArtists);
    const albumRecord = asRecord(record.album);
    const album = text(albumRecord?.name) || text(record.album);
    const entry: ImportedTrack = { title, artist: artists, album: album || undefined };
    if (!out.some((item) => item.title.toLowerCase() === title.toLowerCase() && item.artist === artists)) {
      out.push(entry);
    }
  }

  for (const child of Object.values(record)) collectTracks(child, source, out, depth + 1);
}

function jsonCompatible(raw: string): string {
  return raw
    .replace(/new Date\(\s*["']([^"']+)["']\s*\)/g, '"$1"')
    .replace(/\bundefined\b/g, 'null')
    .replace(/;\s*$/, '');
}

function parseJsonText(raw: string): unknown | undefined {
  const clean = raw.trim();
  if (!clean) return undefined;
  try {
    return JSON.parse(jsonCompatible(clean));
  } catch {
    // Next.js pages prefix their state with a harmless comment/semicolon.
    const start = clean.search(/[{[]/);
    if (start > 0) {
      try {
        return JSON.parse(jsonCompatible(clean.slice(start)));
      } catch {
        // fall through
      }
    }
  }
  return undefined;
}

function parseJsonPayload(payload: string): unknown | undefined {
  const clean = payload.trim();
  if (!clean) return undefined;
  const direct = parseJsonText(clean);
  if (direct !== undefined) return direct;
  // Spotify embeds its React state as base64 in some page variants.
  if (clean.length > 200 && /^[A-Za-z0-9+/=\r\n]+$/.test(clean)) {
    const decoded = Buffer.from(clean, 'base64').toString('utf8');
    return parseJsonText(decoded);
  }
  return undefined;
}

function collectState(html: string): unknown[] {
  const states: unknown[] = [];
  const scripts = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const script of scripts) {
    const payload = script.replace(/^<script\b[^>]*>/i, '').replace(/<\/script>$/i, '');
    if (payload.length < 200) continue;
    const parsed = parseJsonPayload(payload);
    if (parsed) states.push(parsed);
  }
  return states;
}

function parseDescription(description: string | undefined): ImportedTrack[] {
  if (!description) return [];
  return description
    .split(/,|·|•|\|/)
    .map((part) => part.replace(/^(?:with|feat\.?|ft\.?)\s*/i, '').trim())
    .filter((part) => part.length > 2 && part.length < 120 && !/^(the hottest|cover:|listen|spotify|saavn)/i.test(part))
    .slice(0, MAX_TRACKS)
    .map((title) => ({ title, artist: '' }));
}

async function fetchPage(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': UA,
      },
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function importPlaylistFromUrl(rawUrl: string): Promise<ImportedPlaylist> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('Paste a full Spotify or JioSaavn playlist link.');
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http(s) links are supported.');

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const isSpotify = host === 'open.spotify.com' || host.endsWith('.spotify.com');
  const isSaavn = host === 'jiosaavn.com' || host.endsWith('.jiosaavn.com') || host === 'saavn.com';
  if (!isSpotify && !isSaavn) throw new Error('Only Spotify and JioSaavn links are supported right now.');

  const source = isSpotify ? 'spotify' : 'jiosaavn';
  const html = await fetchPage(url.toString());
  const states = collectState(html);
  const tracks: ImportedTrack[] = [];
  for (const state of states) collectTracks(state, source, tracks);
  if (!tracks.length) tracks.push(...parseDescription(meta(html, 'og:description') || meta(html, 'description')));

  let name =
    meta(html, 'og:title') ||
    meta(html, 'twitter:title') ||
    (html.match(/<title>([^<]+)<\/title>/i)?.[1] ? decodeEntities(html.match(/<title>([^<]+)<\/title>/i)![1]) : undefined) ||
    `${source === 'spotify' ? 'Spotify' : 'JioSaavn'} playlist`;
  name = name.replace(/\s*[|·–-]\s*(Spotify|JioSaavn|Songs|Music).*$/i, '').trim() || name;

  if (!tracks.length) {
    throw new Error('Could not read the songs from that link. Make sure the playlist is public.');
  }

  return {
    source,
    name: name.slice(0, 120),
    description: `Imported from ${source === 'spotify' ? 'Spotify' : 'JioSaavn'}`,
    artwork: meta(html, 'og:image'),
    tracks: tracks.slice(0, MAX_TRACKS),
  };
}
