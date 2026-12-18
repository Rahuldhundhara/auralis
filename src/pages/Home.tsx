import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Loader2, Play, Radio } from 'lucide-react';
import type { Card, Shelf as ShelfType, Track } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useAuthStore } from '../stores/auth';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { toast } from '../stores/ui';
import { shuffleArray } from '../lib/format';
import { isAndroidShell } from '../lib/platform';
import { useHomeLogoBg } from '../lib/holiday';
import { useAsync } from '../lib/useAsync';
import { tracksFromPage } from '../lib/actions';
import { currentTasteProfile, personalizedShelves } from '../lib/recommendations';
import { Artwork, Button, ErrorPanel, IconButton, PageSkeleton } from '../components/primitives';
import { Shelf } from '../components/MediaCard';

// Keep the continuation-loaded shelves for the lifetime of the current Home
// feed. Without this, going into a section from deep in Home and pressing Back
// remounts Home with only the first page of shelves, so the saved scroll offset
// has nowhere to land and the feed visibly shrinks.
interface HomeFeedCache {
  uid?: string;
  baseKey: string;
  extraShelves: ShelfType[];
  continuation?: string;
}
let homeFeedCache: HomeFeedCache | undefined;

// Warm the songs visible on Home right after it paints so the first tap
// already has a resolved URL, and pre-buffer the first few with a real audio
// element. The rest of the visible row only needs the resolved URL cached.
const HOME_WARM_COUNT = 6;
const HOME_PRIME_COUNT = 3;
const homeWarm = { seen: new Set<string>(), queue: [] as Track[], running: false };

function queueHomeWarm(tracks: Track[]): void {
  for (const track of tracks) {
    if (!track?.id || track.localPath || track.type === 'episode') continue;
    if (homeWarm.seen.size >= 24 || homeWarm.seen.has(track.id)) continue;
    homeWarm.seen.add(track.id);
    homeWarm.queue.push(track);
  }
  if (homeWarm.running || !homeWarm.queue.length) return;
  homeWarm.running = true;
  void (async () => {
    let primed = 0;
    try {
      while (homeWarm.queue.length) {
        const player = usePlayerStore.getState();
        if (player.loading || player.playing || player.buffering) {
          // A tap started playback. Stop warming immediately so background
          // downloads never compete with the song the listener is hearing.
          for (const pending of homeWarm.queue) homeWarm.seen.delete(pending.id);
          homeWarm.queue.length = 0;
          break;
        }
        const track = homeWarm.queue.shift()!;
        if (player.current?.id === track.id) continue;
        try {
          if (primed < HOME_PRIME_COUNT) {
            if (await player.primeTrack(track)) primed++;
          } else {
            await player.warmTrack(track, true);
          }
        } catch {
          // Best-effort only.
        }
        await new Promise((resolve) => window.setTimeout(resolve, 220));
      }
    } finally {
      homeWarm.running = false;
    }
  })();
}

/** Three-row cylindrical Made-for-you scroller (playlists, likes, recent, searched). */
function MadeForYouRows({ seedTracks }: { seedTracks: Track[] }) {
  const liked = useAppStore((state) => state.library.liked);
  const recent = useAppStore((state) => state.library.recent);
  const playlists = useAppStore((state) => state.library.playlists);
  const searchHistory = useAppStore((state) => state.library.searchHistory);
  const currentTrackId = usePlayerStore((state) => state.current?.id);
  const trackLoading = usePlayerStore((state) => state.loading);
  const [searched, setSearched] = useState<Track[]>([]);

  // Playing a track updates `recent`, and the initial Firebase sync can replace
  // the fallback seed list. Both used to rebuild and reshuffle all three rows,
  // so a card slid away right as the user tapped it. Keep the very first order
  // for the lifetime of this screen and only append tracks that were never
  // shown; a card that has been painted never moves or disappears mid-tap.
  const orderRef = useRef<string[]>([]);
  const poolRef = useRef<Map<string, Track>>(new Map());
  const rows = useMemo(() => {
    const seen = new Set<string>();
    const pool: Track[] = [];
    const add = (track: Track | undefined) => {
      if (!track?.id || seen.has(track.id)) return;
      seen.add(track.id);
      pool.push(track);
    };
    for (const track of [...playlists].sort((a, b) => b.updatedAt - a.updatedAt)) {
      for (const item of track.tracks || []) add(item);
    }
    for (const track of liked) add(track);
    for (const track of recent) add(track);
    for (const track of searched) add(track);
    for (const track of seedTracks) add(track);

    const tracks = poolRef.current;
    for (const track of pool) tracks.set(track.id, track);

    let order = orderRef.current;
    if (!order.length) order = shuffleArray([...tracks.keys()]);
    const known = new Set(order);
    for (const id of tracks.keys()) {
      if (known.has(id)) continue;
      known.add(id);
      order.push(id);
    }
    orderRef.current = order;

    const out: Track[][] = [[], [], []];
    order.forEach((id, index) => {
      const track = tracks.get(id);
      if (track) out[index % 3].push(track);
    });
    return out.filter((row) => row.length >= 2);
  }, [liked, recent, playlists, searched, seedTracks]);

  const baseCount = useMemo(() => {
    const seen = new Set<string>();
    for (const playlist of playlists) for (const track of playlist.tracks || []) if (track?.id) seen.add(track.id);
    for (const track of liked) if (track?.id) seen.add(track.id);
    for (const track of recent) if (track?.id) seen.add(track.id);
    for (const track of seedTracks) if (track?.id) seen.add(track.id);
    return seen.size;
  }, [playlists, liked, recent, seedTracks]);

  useEffect(() => {
    // Searched songs are a bonus: fetch deferred + in parallel, only when the
    // local pool is small, so they never delay the Home feed or a first tap.
    if (baseCount >= 12) return;
    const queries = [...new Set((searchHistory || []).map((q) => q.trim()).filter(Boolean))].slice(0, 2);
    if (!queries.length) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void Promise.allSettled(queries.map((query) => window.auralis.yt.search(query, 'songs'))).then((results) => {
        if (cancelled) return;
        const found: Track[] = [];
        for (const result of results) {
          if (result.status !== 'fulfilled') continue;
          const top = (result.value?.songs || []).find((track) => Boolean(track?.id));
          if (top) found.push(top);
        }
        if (!cancelled) setSearched(found);
      });
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [baseCount, searchHistory]);

  if (!rows.length) return null;

  return (
    <section className="made-for-you-rows">
      <div className="section-heading">
        <div>
          <h2>Made for you</h2>
          <span className="section-subtitle">From your playlists, likes, recent and searched songs</span>
        </div>
      </div>
      <div className="mfy-rows">
        {rows.map((row, rowIndex) => (
          <div className="mfy-row" key={rowIndex}>
            <div className="mfy-tilt">
              <div className="mfy-track">
                {row.map((track, index) => (
                  <button
                    type="button"
                    key={`${track.id}-${index}`}
                    className="mfy-card"
                    onClick={() => {
                      // A Made for you pick becomes the seed of a station:
                      // the next songs stay with the same artist, language
                      // and vibe instead of jumping to another random card.
                      // Podcasts keep their own one-off playback.
                      if (!track?.id) return;
                      if (track.type === 'episode') {
                        usePlayerStore.getState().playQueue([track], 0);
                        return;
                      }
                      void usePlayerStore.getState().startRadio(track, { quiet: true });
                    }}
                    data-track-id={track.id}
                    title={track.title}
                  >
                    <Artwork src={track.thumbnail} alt={track.title} className="mfy-art" />
                    <span className="mfy-copy">
                      <strong>{track.title}</strong>
                      <span>{(track.artists || []).map((a) => a.name).join(', ')}</span>
                    </span>
                    {trackLoading && currentTrackId === track.id ? (
                      <span className="mfy-loading" aria-hidden="true">
                        <Loader2 size={15} className="spin" />
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Trending: one horizontal scroller with three stacked rows, so a single
    finger swipe moves the whole three-row block together. */
function TrendingRows({ shelf }: { shelf: ShelfType }) {
  const navigateEndpoint = useNavStore((state) => state.navigateEndpoint);
  const currentTrackId = usePlayerStore((state) => state.current?.id);
  const trackLoading = usePlayerStore((state) => state.loading);
  const tracks = useMemo(() => tracksFromPage({ shelves: [shelf] }), [shelf]);
  if (!tracks.length) return null;
  return (
    <section className="trending-rows">
      <div className="section-heading">
        <div>
          <h2>{shelf.title || 'Trending'}</h2>
        </div>
        {shelf.endpoint ? (
          <div className="section-heading-actions">
            <Button variant="ghost" size="sm" onClick={() => navigateEndpoint(shelf.endpoint, shelf.title)}>
              Show all
            </Button>
          </div>
        ) : null}
      </div>
      <div className="trending-scroll">
        <div className="trending-grid">
          {tracks.map((track, index) => (
            <button
              type="button"
              key={`${track.id}-${index}`}
              className="mfy-card trending-card"
              onClick={() => {
                const playable = tracks.filter((item) => Boolean(item?.id));
                const target = Math.max(0, playable.findIndex((item) => item.id === track.id));
                if (!playable.length) return;
                usePlayerStore.getState().playQueue(playable, target);
              }}
              title={track.title}
            >
              <Artwork src={track.thumbnail} alt={track.title} className="mfy-art" />
              <span className="mfy-copy">
                <strong>{track.title}</strong>
                <span>{(track.artists || []).map((a) => a.name).join(', ')}</span>
              </span>
              {trackLoading && currentTrackId === track.id ? (
                <span className="mfy-loading" aria-hidden="true">
                  <Loader2 size={15} className="spin" />
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function QuickAccess() {
  const recent = useAppStore((state) => state.library.recent).slice(0, 20);
  const liked = useAppStore((state) => state.library.liked);
  const navigate = useNavStore((state) => state.navigate);
  const railRef = useRef<HTMLDivElement>(null);

  if (!recent.length) return null;

  const createMix = () => {
    const seen = new Set<string>();
    const pool = shuffleArray([...liked, ...recent]).filter((track) => {
      if (seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    });
    if (!pool.length) {
      toast('Like a few songs or play something first, then create a mix.', 'info');
      navigate({ page: 'explore' });
      return;
    }
    const mix = pool.slice(0, 30);
    usePlayerStore.getState().playQueue(mix, 0);
    toast(`Your mix is ready — ${mix.length} ${mix.length === 1 ? 'song' : 'songs'}.`, 'success');
  };

  return (
    <section className="quick-access">
      <div className="section-heading">
        <h2>Recently Played</h2>
        <div className="quick-heading-actions">
          <button type="button" className="text-button" onClick={() => navigate({ page: 'recent' })}>
            See all
          </button>
        </div>
      </div>
      <div className="quick-rail-wrap">
        <div className="quick-rail" ref={railRef}>
          <button type="button" className="quick-card quick-mix-card" onClick={createMix}>
            <span className="quick-mix-art">
              <Radio size={22} />
            </span>
            <span className="quick-text">
              <span className="quick-title">Create a Mix</span>
              <span className="quick-artist">Liked songs and recent plays</span>
            </span>
          </button>
          {recent.map((track, index) => (
            <button
              type="button"
              key={track.id}
              className="quick-card"
              onClick={() => usePlayerStore.getState().playQueue(recent, index)}
            >
              <Artwork src={track.thumbnail} alt={track.title} className="quick-art" />
              <span className="quick-text">
                <span className="quick-title">{track.title}</span>
                <span className="quick-artist">{track.artists.map((artist) => artist.name).join(', ')}</span>
              </span>
              <span className="quick-play">
                <Play size={15} fill="currentColor" />
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function HomeLogoBackground({ pageRef }: { pageRef: RefObject<HTMLDivElement | null> }) {
  const homeLogo = useHomeLogoBg();
  const logoRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const scroller = page.closest('.content-scroll') as HTMLElement | null;
    let frame = 0;
    const update = () => {
      frame = 0;
      const offset = Math.max(0, scroller?.scrollTop || 0);
      if (isAndroidShell) {
        // The layer is fixed and full-width, so only the vertical offset is
        // animated. Anchoring it to scrollTop makes the mark move with the
        // page (and disappear behind the top bar) on every Android WebView.
        if (logoRef.current) logoRef.current.style.transform = `translate3d(0, ${-offset}px, 0)`;
        return;
      }
      const fade = Math.max(0, 1 - offset / 420);
      page.style.setProperty('--home-logo-opacity', String(Math.min(0.28, fade * 0.28)));
      page.style.setProperty('--home-logo-shift', `${Math.min(120, offset * 0.16)}px`);
    };
    const request = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    // The shell restores the last scroll position a frame after mount; a
    // second pass keeps the mark anchored to the restored offset.
    const settle = window.setTimeout(update, 180);
    scroller?.addEventListener('scroll', request, { passive: true });
    // Scroll events do not bubble, but they can be captured at the document
    // level. This also catches the shell scroller if the closest() lookup ran
    // before the layout settled.
    document.addEventListener('scroll', request, { passive: true, capture: true });
    window.addEventListener('resize', request);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      scroller?.removeEventListener('scroll', request);
      document.removeEventListener('scroll', request, { capture: true });
      window.removeEventListener('resize', request);
    };
  }, [pageRef]);

  return (
    <div className="home-logo-bg" ref={logoRef} aria-hidden="true">
      <img src={homeLogo} alt="" draggable={false} />
    </div>
  );
}

const RECOMMENDED_ARTIST_NAMES = ['Arijit Singh', 'Diljit Dosanjh', 'Pritam', 'Shreya Ghoshal'];

const ARTIST_CACHE_KEY = 'auralis.recommendedArtists.v1';
const ARTIST_CACHE_TTL = 24 * 60 * 60_000;

function cachedArtists(): Card[] {
  try {
    const raw = localStorage.getItem(ARTIST_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { at: number; artists: Card[] };
    if (!Array.isArray(parsed.artists) || Date.now() - parsed.at > ARTIST_CACHE_TTL) return [];
    return parsed.artists.filter((card) => card?.thumbnail && (card.browseId || card.id));
  } catch {
    return [];
  }
}

function rememberArtists(artists: Card[]) {
  try {
    localStorage.setItem(ARTIST_CACHE_KEY, JSON.stringify({ at: Date.now(), artists }));
  } catch {
    // Caching is best-effort.
  }
}

function RecommendedArtistStations({ shelves }: { shelves: ShelfType[] }) {
  const navigate = useNavStore((state) => state.navigate);
  const savedArtists = useAppStore((state) => state.library.savedArtists);
  const tasteArtists = useAppStore((state) => state.settings.tasteArtists);
  const [fallback, setFallback] = useState<Card[]>(cachedArtists);
  const [busyId, setBusyId] = useState<string | undefined>();

  const artists = useMemo(() => {
    const seen = new Set<string>();
    const pool: Card[] = [];
    const add = (card: Card) => {
      if (!card || card.type !== 'artist') return;
      const key = card.browseId || card.id;
      if (!key || seen.has(key) || !card.thumbnail) return;
      seen.add(key);
      pool.push({ ...card, id: card.id || key, browseId: card.browseId || key });
    };
    for (const artist of tasteArtists || []) {
      if (artist.thumbnail) {
        add({
          type: 'artist',
          id: artist.id,
          title: artist.name,
          subtitle: 'Your pick',
          thumbnail: artist.thumbnail,
          browseId: artist.id,
          round: true,
        });
      }
    }
    for (const card of savedArtists) add(card);
    for (const shelf of shelves) {
      for (const card of shelf.items) add(card);
    }
    // A search-backed fallback keeps the rail useful on home pages whose
    // shelves are all playlists. Artist results carry the official channel
    // artwork used by YouTube Music.
    for (const card of fallback) add(card);
    return pool.slice(0, 14);
  }, [fallback, savedArtists, shelves, tasteArtists]);

  useEffect(() => {
    let cancelled = false;
    const hasArtistShelf = shelves.some((shelf) => shelf.items.some((card) => card.type === 'artist' && card.thumbnail));
    if (tasteArtists?.length || hasArtistShelf || savedArtists.length || cachedArtists().length >= 4) return;
    const wanted = new Set(RECOMMENDED_ARTIST_NAMES.map((name) => name.toLowerCase()));
    void Promise.allSettled(
      RECOMMENDED_ARTIST_NAMES.map((name) =>
        window.auralis.yt.search(name, 'artists').then((result) => {
          const match = (result.artists || []).find((card) => {
            const title = card.title.toLowerCase();
            return card.thumbnail && (title === name.toLowerCase() || title.includes(name.toLowerCase()));
          });
          return match ? { ...match, id: match.browseId || match.id } : undefined;
        }),
      ),
    ).then((settled) => {
      if (cancelled) return;
      const found = settled
        .filter((entry): entry is PromiseFulfilledResult<Card | undefined> => entry.status === 'fulfilled')
        .map((entry) => entry.value)
        .filter((card): card is Card => Boolean(card && card.thumbnail && wanted.has((card.title || '').toLowerCase())));
      if (found.length) {
        setFallback(found);
        rememberArtists(found);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [savedArtists.length, shelves, tasteArtists?.length]);

  if (!artists.length) return null;

  const startStation = async (card: Card) => {
    if (busyId) return;
    const id = card.browseId || card.id;
    setBusyId(id);
    try {
      const page = await window.auralis.yt.artist(id);
      const tracks = tracksFromPage(page);
      const seed = tracks[0];
      if (seed) {
        usePlayerStore.getState().startRadio(seed);
        toast(`Starting an artist station for ${card.title}…`, 'success');
      } else {
        navigate({ page: 'artist', id });
      }
    } catch {
      toast(`Could not start the ${card.title} station. Opening the artist instead.`, 'error');
      navigate({ page: 'artist', id });
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <section className="artist-stations" aria-label="Recommended artist stations">
      <div className="section-heading">
        <div>
          <h2>Recommended Artist Stations</h2>
        </div>
      </div>
      <div className="artist-station-rail">
        {artists.map((card) => {
          const id = card.browseId || card.id;
          return (
            <div key={id} className={`artist-station-card ${busyId === id ? 'is-busy' : ''}`}>
              <button
                type="button"
                className="artist-station-open"
                onClick={() => navigate({ page: 'artist', id })}
                title={`Open ${card.title}`}
                aria-label={`Open ${card.title}`}
              >
                <span className="artist-station-art">
                  <Artwork src={card.thumbnail} alt={card.title} round />
                </span>
                <span className="artist-station-copy">
                  <strong>{card.title}</strong>
                  <span>{card.subtitle || 'Artist'}</span>
                </span>
              </button>
              <button
                type="button"
                className="artist-station-play"
                onClick={() => void startStation(card)}
                title={`Start a ${card.title} station`}
                aria-label={`Start a ${card.title} station`}
              >
                {busyId === id ? <Loader2 size={17} className="spin" /> : <Radio size={16} />}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function HomePage() {

  const { data, loading, error, reload } = useAsync(() => window.auralis.yt.home(), []);
  const uid = useAuthStore((state) => state.user?.uid);
  const baseKey = `${uid || ''}|${data?.continuation || ''}|${(data?.shelves || []).map((shelf) => shelf.title || '').join('~')}`;
  const [extraShelves, setExtraShelves] = useState<ShelfType[]>([]);
  const [continuation, setContinuation] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  const homeVersionRef = useRef(0);
  const navigate = useNavStore((state) => state.navigate);
  const liked = useAppStore((state) => state.library.liked);
  const recent = useAppStore((state) => state.library.recent);
  const tasteArtists = useAppStore((state) => state.settings.tasteArtists);
  const tasteLanguages = useAppStore((state) => state.settings.tasteLanguages);
  const tasteGenres = useAppStore((state) => state.settings.tasteGenres);
  const recentCount = useAppStore((state) => state.library.recent.length);
  const likedCount = useAppStore((state) => state.library.liked.length);
  // A string selector keeps this stable between renders while still reacting
  // to playlist creation, imports and edits.
  const playlistSignature = useAppStore((state) =>
    state.library.playlists.map((playlist) => `${playlist.id}:${playlist.tracks.length}:${playlist.updatedAt}`).join('|'),
  );
  const [personalShelves, setPersonalShelves] = useState<ShelfType[]>([]);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setRotation((value) => value + 1), 2 * 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const profile = currentTasteProfile();
    if (!profile.artists.length && !profile.languages.length && !playlistSignature && !likedCount && !recentCount) {
      setPersonalShelves([]);
      return;
    }
    void personalizedShelves(profile)
      .then((shelves) => {
        if (!cancelled) setPersonalShelves(shelves);
      })
      .catch(() => {
        if (!cancelled) setPersonalShelves([]);
      });
    return () => {
      cancelled = true;
    };
  }, [tasteArtists, tasteLanguages, tasteGenres, recentCount, likedCount, playlistSignature, rotation]);

  useEffect(() => {
    if (!data) return;
    homeVersionRef.current += 1;
    const cached = homeFeedCache;
    if (cached && cached.uid === uid && cached.baseKey === baseKey) {
      setExtraShelves(cached.extraShelves);
      // Seed the cursor from the first page only. After that we strictly follow
      // the server's continuation token; falling back to the original token
      // would reload the same shelves forever when the feed ends.
      setContinuation(cached.continuation);
      return;
    }
    homeFeedCache = { uid, baseKey, extraShelves: [], continuation: data.continuation };
    setExtraShelves([]);
    setContinuation(data.continuation);
  }, [data, uid, baseKey]);

  const shelves = [...personalShelves, ...(data?.shelves || []), ...extraShelves].filter(
    (shelf) => (shelf.title || '').trim().toLowerCase() !== 'popular episodes',
  );
  // Artist stations follow "Made for you" instead of pushing it below the fold.
  const madeForYouIndex = shelves.findIndex((shelf) => shelf.title === 'Made for you');
  const artistStationsIndex = madeForYouIndex >= 0 ? madeForYouIndex + 1 : 0;
  const hasMore = Boolean(continuation);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !continuation) return;
    const version = homeVersionRef.current;
    const next = continuation;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await window.auralis.yt.home(next);
      if (version !== homeVersionRef.current) return;
      setExtraShelves((current) => {
        const base = [...(data?.shelves || []), ...current];
        const titles = new Set(base.map((shelf) => shelf.title).filter(Boolean));
        const next = [
          ...current,
          ...page.shelves.filter(
            (shelf) =>
              (shelf.title || '').trim().toLowerCase() !== 'popular episodes' &&
              (!shelf.title || !titles.has(shelf.title)),
          ),
        ];
        if (homeFeedCache && homeFeedCache.uid === uid && homeFeedCache.baseKey === baseKey) {
          homeFeedCache.extraShelves = next;
        }
        return next;
      });
      setContinuation(page.continuation);
      if (homeFeedCache && homeFeedCache.uid === uid && homeFeedCache.baseKey === baseKey) {
        homeFeedCache.continuation = page.continuation;
      }
    } catch {
      // Keep the current shelves; the sentinel retries when it is visible again.
    } finally {
      loadingMoreRef.current = false;
      if (version === homeVersionRef.current) setLoadingMore(false);
    }
  }, [continuation, data?.shelves, uid, baseKey]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore) return;
    const root = node.closest('.content-scroll') as HTMLElement | null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { root, rootMargin: '300px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  const homeWarmSignatureRef = useRef('');
  useEffect(() => {
    if (!data) return;
    const collect = () => {
      const byId = new Map<string, Track>();
      const remember = (track: Track | undefined) => {
        if (!track?.id || track.localPath || track.type === 'episode') return;
        byId.set(track.id, track);
      };
      const library = useAppStore.getState().library;
      for (const playlist of library.playlists) for (const track of playlist.tracks || []) remember(track);
      for (const track of library.liked) remember(track);
      for (const track of library.recent) remember(track);
      for (const shelf of personalShelves) for (const item of shelf.items || []) remember(item.track);
      for (const track of tracksFromPage(data)) remember(track);

      const out: Track[] = [];
      const seen = new Set<string>();
      const add = (track: Track | undefined) => {
        if (!track?.id || seen.has(track.id)) return;
        seen.add(track.id);
        out.push(track);
      };
      // Real DOM order of the cards on screen, so the primed songs are the
      // ones the listener can actually tap first.
      const cards = [...document.querySelectorAll<HTMLElement>('button.mfy-card[data-track-id]')];
      const width = window.innerWidth || 360;
      const height = window.innerHeight || 640;
      const isVisible = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < height && rect.right > 0 && rect.left < width - 24;
      };
      for (const element of cards) {
        if (isVisible(element)) add(byId.get(element.dataset.trackId || ''));
      }
      for (const element of cards) add(byId.get(element.dataset.trackId || ''));
      for (const track of tracksFromPage(data)) add(track);
      return out.slice(0, HOME_WARM_COUNT);
    };
    const candidates = collect();
    const signature = candidates.map((track) => track.id).join(',');
    if (!signature || homeWarmSignatureRef.current === signature) return;
    // Start immediately after paint; if the personalised shelves settle a
    // moment later the timer restarts with the same visible cards.
    const timer = window.setTimeout(() => {
      if (homeWarmSignatureRef.current === signature) return;
      homeWarmSignatureRef.current = signature;
      queueHomeWarm(collect());
    }, 100);
    return () => window.clearTimeout(timer);
  }, [data, personalShelves, likedCount, recentCount, playlistSignature]);

  if (loading && !data) return <PageSkeleton />;
  if (error && !data) return <ErrorPanel message={error} retry={reload} />;

  // Personalised picks first; the regular Home feed is the fallback so the
  // section is never empty (new users / signed-out library included).
  const seedTracks = [
    ...(personalShelves.find((shelf) => shelf.title === 'Made for you')?.items || []).map((item) => item.track),
    ...tracksFromPage(data),
  ].filter((track): track is Track => Boolean(track?.id));

  return (
    <div className="page home-page" ref={pageRef}>
      <HomeLogoBackground pageRef={pageRef} />
      <MadeForYouRows seedTracks={seedTracks} />

      <QuickAccess />

      <div className="shelf-stack">
        {shelves
          .filter((shelf) => shelf.title !== 'Made for you')
          .map((shelf, index) => (
            <Fragment key={`${shelf.title}-${index}`}>
              {index === 0 ? <RecommendedArtistStations shelves={shelves} /> : null}
              {shelf.title === 'Trending' ? <TrendingRows shelf={shelf} /> : <Shelf shelf={shelf} />}
            </Fragment>
          ))}
      </div>

      <div ref={sentinelRef} className={`infinite-sentinel ${hasMore ? 'is-loading' : 'is-done'}`} aria-live="polite">
        {hasMore ? (
          <>
            <Loader2 size={16} className={loadingMore ? 'spin' : ''} />
            <span>{loadingMore ? 'Loading more for you…' : 'Keep scrolling for more'}</span>
          </>
        ) : extraShelves.length ? (
          <span>You’re all caught up.</span>
        ) : null}
      </div>
    </div>
  );
}
