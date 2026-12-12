/**
 * Keep artwork URLs as-is for the webview; only normalize known-bad i.ytimg
 * thumbnails. Proxying can hide real covers when the custom protocol fails.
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
    if (absolute.protocol === 'http:' || absolute.protocol === 'https:') return absolute.href;
    return url;
  } catch {
    return /^https?:/i.test(normalized) ? normalized : url;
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
