import { useCallback, useEffect, useRef, useState } from 'react';

interface CacheEntry<T> {
  data: T;
  at: number;
}

/** Recent page payloads survive route remounts, so navigation never flashes a skeleton. */
const pageCache = new Map<string, CacheEntry<unknown>>();
const CACHE_TTL_MS = 5 * 60 * 1000;

export function useAsync<T>(
  loader: () => Promise<T>,
  deps: unknown[],
  options?: { resetOnChange?: boolean; cacheKey?: string },
) {
  const cacheKey = options?.cacheKey;
  const cached = cacheKey ? (pageCache.get(cacheKey) as CacheEntry<T> | undefined) : undefined;
  const cachedFresh = cached && Date.now() - cached.at < CACHE_TTL_MS ? cached : undefined;
  const [data, setData] = useState<T | undefined>(cachedFresh?.data);
  const [loading, setLoading] = useState(!cachedFresh);
  const [error, setError] = useState<string | undefined>();
  const [version, setVersion] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    let cancelled = false;
    // With fresh cached data we revalidate quietly in the background instead
    // of showing a loading state for content the listener already saw.
    setLoading(!cachedFresh);
    setError(undefined);
    if (options?.resetOnChange) setData(undefined);
    loaderRef
      .current()
      .then((result) => {
        if (cacheKey) pageCache.set(cacheKey, { data: result, at: Date.now() });
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { data, loading, error, reload, setData };
}
