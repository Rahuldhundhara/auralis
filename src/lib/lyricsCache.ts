import type { LyricsResult, Track } from '@shared/types';
import { useAppStore } from '../stores/app';

interface CachedLyrics {
  at: number;
  result: LyricsResult | null;
  qualityChecked?: boolean;
}

const RESULT_TTL = 30 * 60_000;
const UNSYNCED_TTL = 5 * 60_000;
const EMPTY_TTL = 2 * 60_000;
const QUALITY_PROVIDERS = ['BetterLyrics', 'LyricsPlus', 'LrcLib', 'YouTubeSubtitle'];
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
  const ttl = !entry.result ? EMPTY_TTL : entry.result.synced ? RESULT_TTL : UNSYNCED_TTL;
  return Date.now() - entry.at < ttl;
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

/** Word-set overlap, tolerant of different line segmentation between providers. */
function tokenOverlap(a: LyricsResult | null, b: LyricsResult | null): number {
  if (!a || !b) return 0;
  const tokens = (r: LyricsResult) =>
    new Set(
      r.lines
        .flatMap((line) => line.text.toLowerCase().split(/[^\p{L}\p{N}']+/gu))
        .filter((word) => word.length > 1),
    );
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.min(left.size, right.size);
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
  if (!entry.result || entry.qualityChecked) return;
  // Never retry untimestamped/unreliable results in the background. Only an
  // already-synced line-level result is worth one upgrade attempt.
  if (!entry.result.synced || hasWordTimings(entry.result)) {
    entry.qualityChecked = true;
    return;
  }
  entry.qualityChecked = true;
  void window.auralis.lyrics
    .fetch(track, QUALITY_PROVIDERS, true)
    .then((result) => {
      if (!result) return;
      // A manual refresh or newer result replaced this cache entry while the
      // background upgrade was running; never overwrite the newer lyrics.
      if (cache.get(key) !== entry) return;
      const current = cache.get(key)?.result;
      const better =
        (result.synced && !current?.synced) || hasWordTimings(result);
      if (!better) return;
      if (current && tokenOverlap(current, result) < 0.35 && textOverlap(current, result) < 0.5) return;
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
  // Every distinct request gets its own sequence. Older responses may still
  // resolve for their original caller, but only the newest may write cache.
  const sequence = ++requestSeq;
  pendingSeq.set(key, sequence);
  const request = window.auralis.lyrics
    .fetch(track, undefined, force)
    .then((result) => {
      if (pendingSeq.get(key) === sequence) {
        cache.set(key, {
          at: Date.now(),
          result: result || null,
          qualityChecked: !result || !result.synced || hasWordTimings(result),
        });
      }
      return result;
    })
    .finally(() => {
      if (pendingSeq.get(key) === sequence) {
        pendingSeq.delete(key);
        if (pending.get(key) === request) pending.delete(key);
      }
    });
  pending.set(key, request);
  return request;
}

/** Warm the cache after playback starts so opening Lyrics is usually instant. */
export function prefetchLyrics(track: Track): Promise<LyricsResult | null> {
  return fetchLyrics(track).catch(() => null);
}
