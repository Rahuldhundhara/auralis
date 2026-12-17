import type { ImportedPlaylist, ImportedTrack } from '../../shared/types';

/**
 * Reads a public Spotify or JioSaavn playlist link and returns its full track
 * list. Nothing is streamed from those services — the renderer matches each
 * title against YouTube Music, so the imported playlist is playable inside Auralis.
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SPOTIFY_PAGE_SIZE = 100;
/**
 * Persisted pathfinder queries rotate; each operation tries its verified hash
 * first and falls back to the other public variants.
 */
const SPOTIFY_PLAYLIST_HASHES: Record<'fetchPlaylist' | 'fetchPlaylistContents', string[]> = {
  fetchPlaylist: [
    '21ea11a6ac75a5f3e01fd365d29c18e0a4a8b7dc09f89bbb5d73910190c6acaf',
    'a65e12194ed5fc443a1cdebed5fabe33ca5b07b987185d63c72483867ad13cb4',
    '86dde7b9d9356e2369414647cf6950cfed96e778e129cfdfc99aea6c1613b3b0',
    '32b05e92e438438408674f95d0fdad8082865dc32acd55bd97f5113b8579092b',
  ],
  fetchPlaylistContents: [
    '32b05e92e438438408674f95d0fdad8082865dc32acd55bd97f5113b8579092b',
    '21ea11a6ac75a5f3e01fd365d29c18e0a4a8b7dc09f89bbb5d73910190c6acaf',
    'a65e12194ed5fc443a1cdebed5fabe33ca5b07b987185d63c72483867ad13cb4',
    '86dde7b9d9356e2369414647cf6950cfed96e778e129cfdfc99aea6c1613b3b0',
  ],
};

type PlaylistSource = 'spotify' | 'jiosaavn';

interface SourceResult {
  name?: string;
  artwork?: string;
  tracks: ImportedTrack[];
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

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
  if (typeof value === 'number') return String(value);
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
        const profile = asRecord(record.profile);
        return (
          text(profile?.name) ||
          text(record.name) ||
          text(record.title) ||
          text(record.artist)
        );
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
function collectTracks(value: unknown, source: PlaylistSource, out: ImportedTrack[], depth = 0): void {
  if (depth > 24) return;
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
    .map((title) => ({ title, artist: '' }));
}

async function fetchPage(url: string, extraHeaders: Record<string, string> = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': UA,
        ...extraHeaders,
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

async function fetchJson(
  url: string,
  extraHeaders: Record<string, string> = {},
  timeoutMs = 15000,
): Promise<{ ok: boolean; status: number; retryAfter: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json',
        ...extraHeaders,
      },
      signal: controller.signal,
      redirect: 'follow',
    });
    const raw = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      retryAfter: Number(response.headers.get('retry-after')) || 0,
      body: parseJsonText(raw) ?? raw,
    };
  } catch {
    return { ok: false, status: 0, retryAfter: 0, body: undefined };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeTracks(tracks: ImportedTrack[]): ImportedTrack[] {
  const out: ImportedTrack[] = [];
  for (const track of tracks) {
    const title = (track.title || '').trim();
    if (!title) continue;
    const artist = (track.artist || '').trim();
    out.push({ title, artist, ...(track.album ? { album: track.album } : {}) });
  }
  return out;
}

function cleanPlaylistName(raw: string | undefined, source: PlaylistSource, fallback: string): string {
  let name = raw || fallback;
  name = name
    .replace(/\s*[|·–-]\s*(Spotify|JioSaavn|Saavn|Songs|Music|Playlist).*$/i, '')
    .replace(/\s+on\s+(Spotify|JioSaavn)\s*$/i, '')
    .trim();
  return (name || fallback).slice(0, 120);
}

function pickLargestArtwork(sources: unknown[]): string | undefined {
  let best: { url: string; area: number } | undefined;
  for (const raw of sources) {
    const record = asRecord(raw);
    const url = text(record?.url);
    if (!url) continue;
    const width = typeof record?.width === 'number' ? record.width : 0;
    const height = typeof record?.height === 'number' ? record.height : 0;
    const area = width * height;
    if (!best || area > best.area) best = { url, area };
  }
  return best?.url;
}

/* ------------------------------------------------------------------ */
/* Spotify                                                             */
/* ------------------------------------------------------------------ */

interface SpotifyEmbedInfo {
  name?: string;
  artwork?: string;
  accessToken?: string;
  tracks: ImportedTrack[];
  tracksByUri: Map<string, ImportedTrack>;
}

function parseSpotifyEmbed(html: string): SpotifyEmbedInfo {
  const empty: SpotifyEmbedInfo = { tracks: [], tracksByUri: new Map() };
  const nextData = html.match(
    /<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i,
  );
  let root: Record<string, unknown> | undefined;
  if (nextData?.[1]) {
    try {
      root = asRecord(JSON.parse(nextData[1]));
    } catch {
      // Fall through to the generic script scanner.
    }
  }
  if (!root) {
    for (const state of collectState(html)) {
      const candidate = asRecord(asRecord(asRecord(state)?.props)?.pageProps);
      if (candidate?.state) {
        root = asRecord(state);
        break;
      }
    }
  }
  if (!root) return empty;

  const pageProps = asRecord(asRecord(root.props)?.pageProps);
  const state = asRecord(pageProps?.state);
  const data = asRecord(state?.data);
  const entity = asRecord(data?.entity);
  const session = asRecord(asRecord(state?.settings)?.session);
  const accessToken =
    typeof session?.accessToken === 'string' && session.accessToken ? session.accessToken : undefined;

  const tracks: ImportedTrack[] = [];
  const tracksByUri = new Map<string, ImportedTrack>();
  const list = Array.isArray(entity?.trackList) ? entity.trackList : [];
  for (const raw of list) {
    const item = asRecord(raw);
    if (!item) continue;
    const title = text(item.title) || text(item.name);
    if (!title) continue;
    const uri = text(item.uri);
    const artist = text(item.subtitle) || artistNames(item.artists);
    const track: ImportedTrack = { title, artist };
    tracks.push(track);
    if (uri.startsWith('spotify:track:')) tracksByUri.set(uri, track);
  }

  const coverArt = asRecord(entity?.coverArt);
  const artwork =
    pickLargestArtwork(Array.isArray(coverArt?.sources) ? coverArt.sources : []) ||
    meta(html, 'og:image');

  return {
    name: text(entity?.name) || text(entity?.title) || meta(html, 'og:title'),
    artwork,
    accessToken,
    tracks,
    tracksByUri,
  };
}

function spotifyPathfinderTrack(raw: unknown): ImportedTrack | null {
  const item = asRecord(raw);
  const wrapper = asRecord(item?.itemV2);
  const data = asRecord(wrapper?.data);
  if (!data) return null;
  const typename = text(data.__typename);
  const uri = text(data.uri);
  if (typename && typename !== 'Track') return null;
  if (uri && !uri.startsWith('spotify:track:')) return null;
  const title = text(data.name);
  if (!title) return null;
  const artistsRecord = asRecord(data.artists);
  const artistItems = Array.isArray(artistsRecord?.items) ? artistsRecord.items : [];
  const artist = artistItems
    .map((artistItem) => {
      const record = asRecord(artistItem);
      const profile = asRecord(record?.profile);
      return text(profile?.name) || text(record?.name);
    })
    .filter(Boolean)
    .join(', ');
  const albumValue = data.albumOfTrack;
  const album = asRecord(albumValue) ? text(asRecord(albumValue)?.name) : text(albumValue);
  return { title, artist, album: album || undefined };
}

interface SpotifyPathfinderPage {
  total?: number;
  rawCount: number;
  tracks: ImportedTrack[];
}

async function fetchSpotifyPathfinderPage(
  playlistId: string,
  token: string,
  offset: number,
  operation: 'fetchPlaylist' | 'fetchPlaylistContents',
): Promise<SpotifyPathfinderPage | null> {
  const variables =
    operation === 'fetchPlaylist'
      ? {
          uri: `spotify:playlist:${playlistId}`,
          offset,
          limit: SPOTIFY_PAGE_SIZE,
          enableWatchFeedEntrypoint: false,
        }
      : {
          uri: `spotify:playlist:${playlistId}`,
          offset,
          limit: SPOTIFY_PAGE_SIZE,
        };

  for (const hash of SPOTIFY_PLAYLIST_HASHES[operation]) {
    const params = new URLSearchParams({
      operationName: operation,
      variables: JSON.stringify(variables),
      extensions: JSON.stringify({
        persistedQuery: { version: 1, sha256Hash: hash },
      }),
    });
    const url = `https://api-partner.spotify.com/pathfinder/v1/query?${params.toString()}`;
    const headers = {
      Authorization: `Bearer ${token}`,
      'app-platform': 'WebPlayer',
      Origin: 'https://open.spotify.com',
      Referer: 'https://open.spotify.com/',
    };

    let result: Awaited<ReturnType<typeof fetchJson>> | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      result = await fetchJson(url, headers);
      if (result.status === 429) {
        await delay(Math.min((result.retryAfter || 1) * 1000, 5000));
        continue;
      }
      if (!result.ok && result.status === 0) {
        await delay(300 * (attempt + 1));
        continue;
      }
      break;
    }
    if (!result || !result.ok) continue;
    const root = asRecord(result.body);
    if (Array.isArray(root?.errors) && root.errors.length) continue;
    const playlistV2 = asRecord(asRecord(root?.data)?.playlistV2);
    const content = asRecord(playlistV2?.content);
    if (!content) continue;
    const rawItems = Array.isArray(content.items) ? content.items : [];
    const tracks: ImportedTrack[] = [];
    for (const raw of rawItems) {
      const track = spotifyPathfinderTrack(raw);
      if (track) tracks.push(track);
    }
    const totalValue = content.totalCount;
    const total =
      typeof totalValue === 'number'
        ? totalValue
        : typeof totalValue === 'string' && totalValue.trim()
          ? Number(totalValue)
          : undefined;
    return {
      total: Number.isFinite(total) ? total : undefined,
      rawCount: rawItems.length,
      tracks,
    };
  }
  return null;
}

async function fetchSpotifyPathfinderTracks(
  playlistId: string,
  token: string,
): Promise<{ tracks: ImportedTrack[]; complete: boolean }> {
  const tracks: ImportedTrack[] = [];
  let total: number | undefined;
  let offset = 0;
  let complete = false;
  // 100 tracks per page; guard only against a misbehaving server loop.
  for (let page = 0; page < 500; page += 1) {
    const result = await fetchSpotifyPathfinderPage(
      playlistId,
      token,
      offset,
      page === 0 ? 'fetchPlaylist' : 'fetchPlaylistContents',
    );
    if (!result) break;
    if (result.total !== undefined) total = result.total;
    tracks.push(...result.tracks);
    if (result.rawCount === 0) {
      complete = true;
      break;
    }
    offset += result.rawCount;
    if (total !== undefined && offset >= total) {
      complete = true;
      break;
    }
    if (total === undefined && result.rawCount < SPOTIFY_PAGE_SIZE) {
      complete = true;
      break;
    }
    await delay(60);
  }
  return { tracks, complete };
}

function spotifyIdToHex(id: string): string | null {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let value = 0n;
  for (const char of id) {
    const index = alphabet.indexOf(char);
    if (index < 0) return null;
    value = value * 62n + BigInt(index);
  }
  return value.toString(16).padStart(32, '0');
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) break;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Last-resort full-list reader: spclient returns every playlist URI, and the
 * metadata service resolves the ones beyond the embed's public preview.
 */
async function fetchSpotifySpclientTracks(
  playlistId: string,
  token: string,
  embed: SpotifyEmbedInfo,
): Promise<ImportedTrack[]> {
  const headers = {
    Authorization: `Bearer ${token}`,
    'app-platform': 'WebPlayer',
    Origin: 'https://open.spotify.com',
    Referer: 'https://open.spotify.com/',
  };
  const playlist = await fetchJson(
    `https://spclient.wg.spotify.com/playlist/v2/playlist/${playlistId}?format=json`,
    headers,
  );
  if (!playlist.ok) return [];
  const contents = asRecord(asRecord(playlist.body)?.contents);
  const rawItems = Array.isArray(contents?.items) ? contents.items : [];
  const uris: string[] = [];
  for (const raw of rawItems) {
    const uri = text(asRecord(raw)?.uri);
    if (uri.startsWith('spotify:track:')) uris.push(uri);
  }
  if (!uris.length) return [];

  const missing = uris.filter((uri) => !embed.tracksByUri.has(uri));
  const resolved = new Map<string, ImportedTrack>();
  if (missing.length) {
    const metadata = await mapWithConcurrency(missing, 8, async (uri) => {
      const id = uri.slice('spotify:track:'.length);
      const hex = spotifyIdToHex(id);
      if (!hex) return null;
      const response = await fetchJson(
        `https://spclient.wg.spotify.com/metadata/4/track/${hex}?market=from_token`,
        headers,
      );
      if (!response.ok) return null;
      const record = asRecord(response.body);
      const title = text(record?.name);
      if (!title) return null;
      const album = text(asRecord(record?.album)?.name);
      const artistList = Array.isArray(record?.artist) ? record.artist : [];
      const artist = artistList
        .map((artistItem) => text(asRecord(artistItem)?.name))
        .filter(Boolean)
        .join(', ');
      return { title, artist, album: album || undefined };
    });
    missing.forEach((uri, index) => {
      const track = metadata[index];
      if (track) resolved.set(uri, track);
    });
  }

  const out: ImportedTrack[] = [];
  for (const uri of uris) {
    const track = embed.tracksByUri.get(uri) || resolved.get(uri);
    if (track) out.push(track);
  }
  return out;
}

function collectPageTracks(html: string, source: PlaylistSource): ImportedTrack[] {
  const tracks: ImportedTrack[] = [];
  for (const state of collectState(html)) collectTracks(state, source, tracks);
  if (!tracks.length) {
    tracks.push(...parseDescription(meta(html, 'og:description') || meta(html, 'description')));
  }
  return tracks;
}

async function readSpotify(url: URL): Promise<SourceResult> {
  const match = url.pathname.match(/\/(?:embed\/)?(playlist|album|track)\/([A-Za-z0-9]{22})/i);
  const kind = match?.[1]?.toLowerCase();
  const id = match?.[2];

  if (kind && id) {
    const embedUrl = `https://open.spotify.com/embed/${kind}/${id}`;
    let embedHtml = '';
    try {
      embedHtml = await fetchPage(embedUrl);
    } catch {
      // Fall back to the public page below.
    }
    const embed: SpotifyEmbedInfo = embedHtml
      ? parseSpotifyEmbed(embedHtml)
      : { tracks: [], tracksByUri: new Map() };
    let tracks = embed.tracks;

    if (kind === 'playlist' && embed.accessToken) {
      const pathfinder = await fetchSpotifyPathfinderTracks(id, embed.accessToken);
      if (pathfinder.tracks.length) {
        tracks = pathfinder.tracks;
        if (!pathfinder.complete) {
          const fallback = await fetchSpotifySpclientTracks(id, embed.accessToken, embed);
          if (fallback.length > tracks.length) tracks = fallback;
        }
      } else {
        const fallback = await fetchSpotifySpclientTracks(id, embed.accessToken, embed);
        if (fallback.length) tracks = fallback;
      }
    }

    let name = embed.name;
    let artwork = embed.artwork;
    if (!tracks.length) {
      const html = await fetchPage(url.toString());
      tracks = collectPageTracks(html, 'spotify');
      name = name || meta(html, 'og:title') || meta(html, 'twitter:title');
      artwork = artwork || meta(html, 'og:image');
    }
    if (tracks.length) {
      return {
        name: cleanPlaylistName(name, 'spotify', 'Spotify playlist'),
        artwork,
        tracks,
      };
    }
  }

  const html = await fetchPage(url.toString());
  return {
    name: cleanPlaylistName(
      meta(html, 'og:title') || meta(html, 'twitter:title'),
      'spotify',
      'Spotify playlist',
    ),
    artwork: meta(html, 'og:image'),
    tracks: collectPageTracks(html, 'spotify'),
  };
}

/* ------------------------------------------------------------------ */
/* JioSaavn                                                            */
/* ------------------------------------------------------------------ */

function parseJioSaavnPage(html: string): Record<string, unknown> | undefined {
  const match = html.match(/window\.__INITIAL_DATA__\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/i);
  if (!match?.[1]) return undefined;
  const parsed = parseJsonText(match[1]);
  const data = asRecord(parsed);
  const playlistState = asRecord(data?.playlist);
  return asRecord(playlistState?.playlist);
}

function jioSaavnApiTrack(raw: unknown): ImportedTrack | null {
  const item = asRecord(raw);
  if (!item) return null;
  const title = text(item.title) || text(item.song) || text(item.name);
  if (!title) return null;
  const moreInfo = asRecord(item.more_info);
  const artistMap = asRecord(moreInfo?.artistMap);
  const primary = Array.isArray(artistMap?.primary_artists) ? artistMap.primary_artists : [];
  let artist = primary
    .map((artistItem) => text(asRecord(artistItem)?.name))
    .filter(Boolean)
    .join(', ');
  if (!artist) {
    artist =
      text(item.singers) ||
      text(item.primary_artists) ||
      artistNames(item.artists) ||
      text(item.subtitle).split(/\s+-\s+/)[0] ||
      '';
  }
  const album = text(moreInfo?.album) || text(item.album);
  return { title, artist, album: album || undefined };
}

async function fetchJioSaavnApi(
  numericId: string,
  referer: string,
  extra = '',
): Promise<Record<string, unknown> | undefined> {
  const url =
    `https://www.jiosaavn.com/api.php?__call=playlist.getDetails` +
    `&listid=${encodeURIComponent(numericId)}&_format=json&_marker=0&api_version=4&ctx=web6dot0${extra}`;
  const response = await fetchJson(url, {
    Referer: referer,
    Origin: 'https://www.jiosaavn.com',
  });
  if (!response.ok) return undefined;
  return asRecord(response.body);
}

async function fetchJioSaavnApiTracks(
  numericId: string,
  referer: string,
): Promise<{ tracks: ImportedTrack[]; title?: string; artwork?: string }> {
  const first = await fetchJioSaavnApi(numericId, referer);
  if (!first) return { tracks: [] };
  let list: unknown[] = Array.isArray(first.list) ? first.list : [];
  const totalValue = first.list_count;
  const total =
    typeof totalValue === 'number'
      ? totalValue
      : typeof totalValue === 'string' && totalValue.trim()
        ? Number(totalValue)
        : list.length;

  if (Number.isFinite(total) && total > list.length) {
    // The API returns the whole list by default, but if a deployment trims it,
    // walk explicit pages until we have every song.
    const paged: unknown[] = [];
    const maxPages = Math.ceil(total / 100) + 2;
    for (let page = 1; page <= maxPages && paged.length < total; page += 1) {
      const pageData = await fetchJioSaavnApi(numericId, referer, `&n=100&p=${page}`);
      const pageList = Array.isArray(pageData?.list) ? pageData.list : [];
      if (!pageList.length) break;
      paged.push(...pageList);
    }
    if (paged.length > list.length) list = paged;
  }

  const tracks: ImportedTrack[] = [];
  let artwork: string | undefined;
  for (const item of list) {
    const record = asRecord(item);
    if (!artwork) {
      const image = text(record?.image);
      if (/^https?:\/\//i.test(image)) artwork = image;
    }
    const track = jioSaavnApiTrack(item);
    if (track) tracks.push(track);
  }
  return { tracks, title: text(first.title) || text(first.name), artwork };
}

async function readJioSaavn(url: URL): Promise<SourceResult> {
  const html = await fetchPage(url.toString());
  const pagePlaylist = parseJioSaavnPage(html);
  const numericId = pagePlaylist ? text(pagePlaylist.id) : '';

  let apiTracks: ImportedTrack[] = [];
  let apiTitle: string | undefined;
  let apiArtwork: string | undefined;
  if (numericId) {
    try {
      const api = await fetchJioSaavnApiTracks(numericId, url.toString());
      apiTracks = api.tracks;
      apiTitle = api.title;
      apiArtwork = api.artwork;
    } catch {
      // Fall back to the page state below.
    }
  }

  const tracks = apiTracks.length ? apiTracks : collectPageTracks(html, 'jiosaavn');
  const pageTitle = pagePlaylist ? text(pagePlaylist.title) : undefined;
  return {
    name: cleanPlaylistName(
      apiTitle || pageTitle || meta(html, 'og:title') || meta(html, 'twitter:title'),
      'jiosaavn',
      'JioSaavn playlist',
    ),
    artwork: meta(html, 'og:image') || meta(html, 'twitter:image') || apiArtwork,
    tracks,
  };
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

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

  const source: PlaylistSource = isSpotify ? 'spotify' : 'jiosaavn';
  const result = isSpotify ? await readSpotify(url) : await readJioSaavn(url);
  const tracks = normalizeTracks(result.tracks);

  if (!tracks.length) {
    throw new Error('Could not read the songs from that link. Make sure the playlist is public.');
  }

  return {
    source,
    name: cleanPlaylistName(
      result.name,
      source,
      source === 'spotify' ? 'Spotify playlist' : 'JioSaavn playlist',
    ),
    description: `Imported from ${source === 'spotify' ? 'Spotify' : 'JioSaavn'}`,
    artwork: result.artwork,
    tracks,
  };
}
