import { isAndroidShell } from './platform';

/**
 * Hosts whose artwork is routed through the auralis-media image proxy.
 * Everything else (local files, already-proxied URLs, unknown CDNs) passes
 * through untouched, so a missing proxy can never break an image that would
 * otherwise load.
 */
const PROXY_HOSTS = /(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com|youtube\.com|google\.com|gstatic\.com|googleapis\.com)$/i;
const PROXIED_PREFIX = 'auralis-media://image/';
const LOCAL_MEDIA_PREFIX = 'auralis-media://local/';

/**
 * Renderer-safe base64url: Vite does not polyfill Node's Buffer, so the URL
 * payload is encoded with TextEncoder + btoa instead.
 */
function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Wraps a remote artwork URL in the main-process image proxy:
 * auralis-media://image/<base64url>. The proxy adds the YouTube Music
 * referer, retries transient failures and caches responses in memory and
 * on disk, so covers survive restarts and load instantly on repeat visits.
 */
export function proxiedArtwork(src?: string): string | undefined {
  if (!src) return undefined;
  // The Android WebView shell has no Electron protocol handler; it loads
  // artwork directly from the network.
  if (isAndroidShell) return src;
  if (src.startsWith(PROXIED_PREFIX) || src.startsWith(LOCAL_MEDIA_PREFIX) || src.startsWith('data:')) return src;
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:' || !PROXY_HOSTS.test(url.hostname)) return src;

    // Library entries saved by older builds still carry tiny poster variants.
    // Upgrade them here so every view gets a sharp cover without re-parsing.
    let sharp = src;
    if (/ytimg\.com\/vi\//i.test(sharp)) {
      sharp = sharp.replace(/\/mqdefault\.(jpg|webp)(?=($|[?&]))/i, '/hqdefault.$1');
      // hq720 URLs carry signed `sqp`/`rs` tokens that expire. The plain
      // hqdefault poster is always available and never goes stale.
      if (/\/hq720\.jpg(?=($|[?&]))/i.test(sharp)) {
        sharp = sharp.replace(/\/hq720\.jpg(?=($|[?&]))/i, '/hqdefault.jpg').replace(/[?&].*$/, '');
      }
    }
    sharp = sharp.replace(/=w(\d+)-h(\d+)/i, (match, w: string, h: string) =>
      Math.max(Number(w) || 0, Number(h) || 0) < 480 ? '=w544-h544' : match,
    );
    sharp = sharp.replace(/=s(\d+)/i, (match, s: string) => (Number(s) < 480 ? '=s544' : match));

    return `${PROXIED_PREFIX}${base64UrlEncode(sharp)}`;
  } catch {
    return src;
  }
}

const YOUTUBE_ID = /^[\w-]{11}$/;

/**
 * Artwork for a track/card. Some library entries (older imports and radio
 * results) were saved without a thumbnail at all; for any YouTube item the
 * video ID is enough to reconstruct a stable, always-available cover.
 */
export function trackArtwork(item: { id?: string; thumbnail?: string } | undefined | null): string | undefined {
  if (!item) return undefined;
  if (item.thumbnail) return item.thumbnail;
  if (item.id && YOUTUBE_ID.test(item.id)) return `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`;
  return undefined;
}

/**
 * Rewrites a YouTube artwork URL to the decode size the current view needs.
 * Parsers clamp thumbnails to card size; the full Now Playing cover asks for
 * a larger variant of the same URL, so only one image is decoded at a time.
 */
export function sizedArtwork(src: string | undefined, size: number): string | undefined {
  if (!src || !/googleusercontent\.com|ggpht\.com|ytimg\.com/i.test(src)) return src;
  let output = src;
  if (/=w\d+-h\d+/.test(output)) output = output.replace(/=w\d+-h\d+/, `=w${size}-h${size}`);
  else if (/=s\d+/.test(output)) output = output.replace(/=s\d+/, `=s${size}`);
  if (/ytimg\.com\/vi\//i.test(output)) {
    const poster =
      size >= 960 ? 'maxresdefault' : size >= 640 ? 'sddefault' : size >= 480 ? 'hqdefault' : 'mqdefault';
    output = output.replace(
      /\/(maxresdefault|hq720|sddefault|hqdefault|mqdefault)\.(jpg|webp)(?=($|[?&]))/i,
      `/${poster}.$2`,
    );
  }
  return output;
}
