/**
 * Music artwork should look sharp on large cards and the hero banner, so the
 * known YouTube thumbnail hosts are upgraded to their highest-resolution
 * variant. Unknown hosts are left untouched.
 */
export function normalizeArtworkUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname;

    // ytimg / img.youtube thumbnails come in named sizes. hqdefault (480x360)
    // is visibly soft at hero size, while maxresdefault (1280x720) is sharp.
    if (host === 'i.ytimg.com' || host === 'img.youtube.com' || host === 'youtube.com' || host === 'www.youtube.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const videoIndex = parts.findIndex((part) => part === 'vi' || part === 'vi_webp');
      const id = videoIndex >= 0 ? parts[videoIndex + 1] : undefined;
      if (id) return `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
    }

    // Google's image CDN serves the same asset at any requested size. Search
    // and chart rows often hand back =w60-h60 covers; request a clean size.
    if (/^(lh\d|yt3)\.googleusercontent\.com$/.test(host)) {
      let next = url.replace(/=w\d+-h\d+/, '=w544-h544');
      next = next.replace(/=s\d+(-[^=]*)?$/, '=s320$1');
      return next;
    }

    return url;
  } catch {
    return url;
  }
}

/**
 * A YouTube video id is enough to build a stable cover URL even when a track
 * record was saved before we started persisting thumbnails (older Firestore
 * likes, local history rows, imported playlists).
 */
export function youtubeVideoId(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.href : 'https://localhost/');
    if (
      parsed.hostname !== 'i.ytimg.com' &&
      parsed.hostname !== 'img.youtube.com' &&
      parsed.hostname !== 'youtube.com' &&
      parsed.hostname !== 'www.youtube.com'
    ) {
      return undefined;
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    const index = parts.findIndex((part) => part === 'vi' || part === 'vi_webp');
    const id = index >= 0 ? parts[index + 1] : undefined;
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

export function youtubeThumbnail(videoId?: string): string | undefined {
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return undefined;
  return `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
}

export function trackThumbnail(track?: {
  id?: string;
  thumbnail?: string;
  source?: string;
} | null): string | undefined {
  if (!track) return undefined;
  if (track.thumbnail) return track.thumbnail;
  // Locally added files have opaque ids and no YouTube cover.
  if (track.source === 'local') return undefined;
  return youtubeThumbnail(track.id);
}

/**
 * A single URL cannot always be upgraded: a small upload may not have an HD
 * rendition. These are the progressively smaller variants used by <Artwork>
 * before it gives up and shows the local proxy or initials.
 */
export function artworkFallback(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'i.ytimg.com') return undefined;
    if (parsed.pathname.endsWith('/maxresdefault.jpg')) {
      return `${parsed.origin}${parsed.pathname.replace(/maxresdefault\.jpg$/, 'hq720.jpg')}`;
    }
    if (parsed.pathname.endsWith('/hq720.jpg')) {
      return `${parsed.origin}${parsed.pathname.replace(/hq720\.jpg$/, 'sddefault.jpg')}`;
    }
    if (parsed.pathname.endsWith('/sddefault.jpg')) {
      return `${parsed.origin}${parsed.pathname.replace(/sddefault\.jpg$/, 'hqdefault.jpg')}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function displayArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  if (/^(auralis-media|data|blob|file):/i.test(url)) return url;
  const normalized = normalizeArtworkUrl(url) || url;
  try {
    const absolute = new URL(normalized, window.location.href);
    if (absolute.protocol === 'http:' || absolute.protocol === 'https:') return absolute.href;
    return url;
  } catch {
    return /^https?:/i.test(normalized) ? normalized : url;
  }
}

/** CSS background-image value that degrades to a smaller thumbnail if the HD
 * rendition does not exist for a particular upload. */
export function artworkBackground(url?: string): string | undefined {
  const primary = displayArtwork(url);
  if (!primary) return undefined;
  const safe = (value: string) => `url("${value.replace(/"/g, '%22')}")`;
  const fallback = artworkFallback(primary);
  return fallback ? `${safe(primary)}, ${safe(fallback)}` : safe(primary);
}

function proxyArtworkExact(url: string): string {
  if (/^(auralis-media|data|blob|file):/i.test(url)) return url;
  try {
    const base64 = window.btoa(unescape(encodeURIComponent(url)));
    return `auralis-media://image/${base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  } catch {
    return url;
  }
}

/** All quality variants for artwork, highest resolution first. */
export function artworkVariants(url?: string): string[] {
  if (!url) return [];
  if (/^(auralis-media|data|blob|file):/i.test(url)) return [url];
  const list: string[] = [];
  let current: string | undefined = normalizeArtworkUrl(url) || url;
  while (current && !list.includes(current)) {
    list.push(current);
    const next = artworkFallback(current);
    if (!next || next === current) break;
    current = next;
  }
  return list;
}

/**
 * Small, reliable renditions for colour sampling. A 320-480px JPEG has the
 * same colours as the 1280px hero and avoids downloading (or failing on) the
 * large rendition while the song is starting.
 */
export function proxiedPaletteCandidates(url?: string): string[] {
  if (!url) return [];
  if (/^(data|blob|file|auralis-media):/i.test(url)) return [url];
  const videoId = youtubeVideoId(url);
  if (videoId) {
    return [
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/hq720.jpg`,
      `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
    ].map(proxyArtworkExact);
  }
  const normalized = normalizeArtworkUrl(url) || url;
  const list = [proxyArtworkExact(normalized)];
  const fallback = artworkFallback(normalized);
  if (fallback) list.push(proxyArtworkExact(fallback));
  return list;
}

/**
 * Canvas-based colour extraction still needs a same-origin response, so that
 * one image is routed through the local proxy with CORS headers.
 */
export function proxiedArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  if (/^(auralis-media|data|blob|file):/i.test(url)) return url;
  const normalized = normalizeArtworkUrl(url) || url;
  return proxyArtworkExact(normalized);
}
