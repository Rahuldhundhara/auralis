import type { NavEndpoint, Track } from "@shared/types";

/**
 * Official YouTube Charts song playlists. The IDs are stable chart homes; the
 * entries inside them are refreshed by YouTube, so the row always follows the
 * current global and India charts rather than a hand-picked song list.
 */
const GLOBAL_CHART = "VLPL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i";
const INDIA_CHART = "VLPL4fGSI1pDJn4pTWyM3t61lOyZ6_4jcNOw";

const CACHE_TTL = 3 * 60_000;

export interface TrendingNow {
  tracks: Track[];
  endpoint: NavEndpoint;
}

let cache: { at: number; value: TrendingNow } | null = null;
let pending: Promise<TrendingNow> | null = null;

function chartTracks(page: Awaited<ReturnType<typeof window.auralis.yt.playlist>>): Track[] {
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const shelf of page.shelves || []) {
    for (const card of shelf.items || []) {
      const track = card.track;
      if (!track?.id || !track.thumbnail || seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
    }
  }
  return tracks;
}

/** Interleave the two charts so both worldwide and India hits are visible. */
function weave(global: Track[], india: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  const max = Math.max(global.length, india.length);
  for (let i = 0; i < max; i += 1) {
    for (const source of [global[i], india[i]]) {
      if (!source || seen.has(source.id)) continue;
      seen.add(source.id);
      out.push(source);
    }
  }
  return out.slice(0, 20);
}

/**
 * Fetch the current Worldwide + India song charts. Main process already caches
 * each browse for two minutes; this second cache avoids repeating both calls
 * while Home is kept alive. It expires before the periodic Home refresh.
 */
export async function fetchTrendingNow(): Promise<TrendingNow> {
  if (cache && Date.now() - cache.at < CACHE_TTL) return cache.value;
  if (pending) return pending;
  const request = (async () => {
    const [globalPage, indiaPage] = await Promise.all([
      window.auralis.yt.playlist(GLOBAL_CHART),
      window.auralis.yt.playlist(INDIA_CHART),
    ]);
    const value: TrendingNow = {
      tracks: weave(chartTracks(globalPage), chartTracks(indiaPage)),
      endpoint: { playlistId: GLOBAL_CHART.replace(/^VL/, "") },
    };
    cache = { at: Date.now(), value };
    return value;
  })();
  pending = request;
  try {
    return await request;
  } finally {
    if (pending === request) pending = null;
  }
}
