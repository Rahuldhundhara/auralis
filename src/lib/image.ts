/**
 * YouTube's image CDN intermittently returns opaque responses that Chromium's
 * ORB blocks when loaded directly. Route every remote cover through Auralis'
 * own cached image proxy so artwork loads reliably, while leaving local/data
 * URLs untouched.
 */
export function displayArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  if (/^(auralis-media|data|blob|file):/i.test(url)) return url;
  try {
    const absolute = new URL(url, window.location.href);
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
  try {
    const base64 = window.btoa(unescape(encodeURIComponent(url)));
    return `auralis-media://image/${base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  } catch {
    return url;
  }
}
