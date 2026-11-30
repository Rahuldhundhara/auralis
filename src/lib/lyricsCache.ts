import type { LyricsResult, Track } from '@shared/types';
import { useAppStore } from '../stores/app';

interface CachedLyrics {
  at: number;
  result: LyricsResult | null;
  qualityChecked?: boolean;
}

const RESULT_TTL = 30 * 60_000;
const EMPTY_TTL = 2 * 60_000;
const QUALITY_PROVIDERS = ['BetterLyrics', 'LyricsPlus', 'YouTubeSubtitle'];
const cache = new Map<string, CachedLyrics>();
const pending = new Map<string, Promise<LyricsResult | null>>();
const pendingSeq = new Map<string, number>();
let requestSeq = 0;
type QualityListener = (track: Track, result: LyricsResult) => void;
const qualityListeners = new Set<QualityListener>();

function keyFor(track: Track): string {
  const providers = useAppStore.getState().settings.lyricsProviders.join(',');
  return [
    track.id,
    track.title,
    (track.artists || []).map((artist) => artist.name).join(','),
    Math.round(track.duration || 0),
    providers,
  ].join(':');
}

function fresh(entry: CachedLyrics | undefined): boolean {
  if (!entry) return false;
  return Date.now() - entry.at < (entry.result ? RESULT_TTL : EMPTY_TTL);
}

function hasWordTimings(result: LyricsResult | null): boolean {
  return Boolean(
    result?.lines.some((line) =>
      line.words?.some(
        (word) =>
          Number.isFinite(word.start) &&
          Number.isFinite(word.end) &&
          word.end > word.start,
      ),
    ),
  );
}

/** Guard against swapping in captions for a completely different song. */
function textOverlap(a: LyricsResult | null, b: LyricsResult | null): number {
  if (!a || !b) return 0;
  const texts = new Set(
    a.lines.map((line) => line.text.trim().toLowerCase()).filter(Boolean),
  );
  if (!texts.size) return 0;
  let matches = 0;
  for (const line of b.lines) {
    if (texts.has(line.text.trim().toLowerCase())) matches += 1;
  }
  return matches / texts.size;
}

/** Observe a background upgrade from line-level to word-timed lyrics. */
export function onLyricsUpgrade(listener: QualityListener): () => void {
  qualityListeners.add(listener);
  return () => qualityListeners.delete(listener);
}

/**
 * A line-level result can be cached for 30 minutes while a word-capable
 * provider is still waiting in the background. Refresh it once so the panel
 * can upgrade without waiting for a manual Refresh click.
 */
function scheduleQualityRefresh(track: Track, key: string, entry: CachedLyrics): void {
  if (!entry.result || hasWordTimings(entry.result) || entry.qualityChecked) return;
  entry.qualityChecked = true;
  void window.auralis.lyrics
    .fetch(track, QUALITY_PROVIDERS, true)
    .then((result) => {
      if (!result || !hasWordTimings(result)) return;
      const current = cache.get(key);
      if (current && textOverlap(current.result, result) < 0.6) return;
      cache.set(key, { at: Date.now(), result, qualityChecked: true });
      for (const listener of qualityListeners) listener(track, result);
    })
    .catch(() => undefined);
}

/** Return a previously fetched result (including a known "no lyrics" result). */
export function peekLyrics(track: Track | undefined): CachedLyrics | undefined {
  if (!track) return undefined;
  const key = keyFor(track);
  const entry = cache.get(key);
  if (!fresh(entry)) {
    cache.delete(key);
    return undefined;
  }
  scheduleQualityRefresh(track, key, entry!);
  return entry;
}

/**
 * Fetched lyrics are shared by the background prefetch and the panel. The
 * in-flight map prevents opening the Now Playing panel from starting a second
 * set of provider requests while the prefetch is still running.
 */
export async function fetchLyrics(track: Track, force = false): Promise<LyricsResult | null> {
  const key = keyFor(track);
  if (!force) {
    const entry = cache.get(key);
    if (entry && fresh(entry)) {
      scheduleQualityRefresh(track, key, entry);
      return entry.result;
    }
  }
  const running = pending.get(key);
  // A manual Refresh must start a fresh request instead of joining an older
  // in-flight fetch that is about to repopulate the cache with stale lyrics.
  if (running && !force) return running;
  if (force) {
    pending.delete(key);
    pendingSeq.set(key, ++requestSeq);
  }
  const sequence = pendingSeq.get(key) ?? 0;
  const request = window.auralis.lyrics
    .fetch(track, undefined, force)
    .then((result) => {
      cache.set(key, { at: Date.now(), result: result || null, qualityChecked: hasWordTimings(result) });
      return result;
    })
    .finally(() => {
      if (pendingSeq.get(key) === sequence) {
        pending.delete(key);
        pendingSeq.delete(key);
      }
    });
  pending.set(key, request);
  return request;
}

/** Warm the cache after playback starts so opening Lyrics is usually instant. */
export function prefetchLyrics(track: Track): Promise<LyricsResult | null> {
  return fetchLyrics(track).catch(() => null);
}
