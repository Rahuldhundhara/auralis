import type { Track } from '@shared/types';
import { trackThumbnail, youtubeThumbnail } from './image';

/**
 * Legacy library / Firestore rows occasionally have an opaque id and no
 * imageUrl. A valid YouTube id is handled locally by trackThumbnail(); this
 * module is the last-resort title lookup for older records whose id cannot be
 * used to construct a thumbnail URL. Results are cached for the session so a
 * list or route remount never repeats the search.
 */
const cache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | undefined>>();

function cacheKey(track: Track): string {
  const artist = track.artists?.map((item) => item.name).join(', ') || '';
  return `${track.id}|${track.title}|${artist}`;
}

function normalizeTitle(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function cachedTrackThumbnail(track?: Track | null): string | undefined {
  if (!track) return undefined;
  const direct = trackThumbnail(track);
  if (direct) return direct;
  const hit = cache.get(cacheKey(track));
  return hit || undefined;
}

async function lookup(track: Track): Promise<string | undefined> {
  const query = `${track.title} ${track.artists?.map((item) => item.name).join(' ') || ''}`.trim();
  if (!query || !window.auralis?.yt?.search) return undefined;
  try {
    const results = await window.auralis.yt.search(query, 'songs');
    const candidates = [...(results?.songs || []), ...(results?.videos || [])];
    const wanted = normalizeTitle(track.title);
    const best =
      candidates.find((item) => {
        if (!item?.thumbnail) return false;
        const title = normalizeTitle(item.title || '');
        return Boolean(title && wanted && (title.includes(wanted) || wanted.includes(title)));
      }) || candidates.find((item) => item?.thumbnail);
    const thumb = best ? best.thumbnail || youtubeThumbnail(best.id) : undefined;
    return thumb;
  } catch {
    return undefined;
  }
}

export async function resolveTrackThumbnail(track: Track): Promise<string | undefined> {
  const direct = trackThumbnail(track);
  if (direct) return direct;
  if (track.source === 'local') return undefined;
  const key = cacheKey(track);
  if (cache.has(key)) return cache.get(key) || undefined;
  const pending = inflight.get(key);
  if (pending) return pending;
  const request = lookup(track)
    .then((thumb) => {
      cache.set(key, thumb || null);
      return thumb;
    })
    .catch(() => {
      cache.set(key, null);
      return undefined;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, request);
  return request;
}
