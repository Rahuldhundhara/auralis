/**
 * YouTube's image CDN intermittently returns opaque responses that Chromium's
 * ORB blocks when loaded directly. Route remote covers through Auralis' own
 * cached image proxy; keep local/data URLs and same-origin assets direct.
 */
export function normalizeArtworkUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'i.ytimg.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts[0] === 'vi' && parts[1]) {
        return `https://i.ytimg.com/vi/${parts[1]}/hqdefault.jpg`;
      }
    }
    return url;
  } catch {
    return url;
  }
}

export function displayArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  if (/^(auralis-media|data|blob|file):/i.test(url)) return url;
  const normalized = normalizeArtworkUrl(url) || url;
  try {
    const absolute = new URL(normalized, window.location.href);
    if (absolute.origin === window.location.origin) return absolute.href;
    if (absolute.protocol === 'http:' || absolute.protocol === 'https:') {
      return proxiedArtwork(absolute.href);
    }
    return url;
  } catch {
    return /^https?:/i.test(url) ? proxiedArtwork(url) : url;
  }
}

/**
 * Canvas-based colour extraction still needs a same-origin response, so that
 * one image is routed through the local proxy with CORS headers.
 */
export function proxiedArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  if (/^(auralis-media|data|blob|file):/.test(url)) return url;
  const normalized = normalizeArtworkUrl(url) || url;
  try {
    const base64 = window.btoa(unescape(encodeURIComponent(normalized)));
    return `auralis-media://image/${base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  } catch {
    return url;
  }
}
