import { useEffect, useMemo, useState } from 'react';
import { ListMusic, Pause, Play, RotateCw } from 'lucide-react';
import type { Card, Shelf as ShelfType, Track } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useCloudStore } from '../stores/cloud';
import type { CloudSignals } from '../lib/taste';
import { toast, useUiStore } from '../stores/ui';
import { formatDuration, shuffleArray } from '../lib/format';
import { THOUGHT_INTERVAL_MS, heroThought, thoughtBucket, type HeroThought } from '../lib/heroThought';
import { heroCopy, paletteVars, useHeroPalette } from '../lib/hero';
import { proxiedArtwork, trackArtwork } from '../lib/artwork';
import { curateRadioTracks, discoverSeed, onRepeatMix, recommendTracks, tasteProfile, trackKey } from '../lib/taste';
import { detectLane } from '../lib/lane';
import { languageSummary, artistMeta } from '../lib/onboarding';
import { useAsync } from '../lib/useAsync';
import { tracksFromPage } from '../lib/actions';
import { Artwork, Button, ErrorPanel, IconButton, PageSkeleton } from '../components/primitives';
import { Shelf } from '../components/MediaCard';

/** Artists chosen in onboarding, kept as a real shelf of channel cards. */
function YourArtists() {
  const artists = useAppStore((state) => state.settings.tasteArtists);
  const languages = useAppStore((state) => state.settings.tasteLanguages);

  if (!artists?.length) return null;

  const labels = languageSummary(languages ?? []);
  const items: Card[] = artists.map((artist) => ({
    type: 'artist',
    id: artist.id,
    browseId: artist.id,
    title: artist.name,
    subtitle: artistMeta(artist.subtitle),
    thumbnail: artist.thumbnail,
    round: true,
  }));
  return <Shelf shelf={{ title: 'Your artists', items }} />;
}

/** Re-render the thought exactly when the ten-minute slot turns over. */
function useThoughtBucket() {
  const [bucket, setBucket] = useState(() => thoughtBucket());
  useEffect(() => {
    let timer = 0;
    const sync = () => setBucket(thoughtBucket());
    const schedule = () => {
      const delay = THOUGHT_INTERVAL_MS - (Date.now() % THOUGHT_INTERVAL_MS) + 200;
      timer = window.setTimeout(() => {
        sync();
        schedule();
      }, delay);
    };
    schedule();
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  return bucket;
}

function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 23) return 'Good evening';
  return 'Still up?';
}

/**
 * The dynamic home hero. The whole stage follows the current track:
 * backdrop, artwork and accent palette crossfade on every change, and the
 * idle state keeps its own voice so it never looks broken.
 */
function HomeVibeStage({ thought, heroTrack }: { thought: HeroThought; heroTrack?: Track }) {
  const current = usePlayerStore((state) => state.current);
  const playing = usePlayerStore((state) => state.playing);
  const toggle = usePlayerStore((state) => state.toggle);
  const navigate = useNavStore((state) => state.navigate);
  const setQueueOpen = useUiStore((state) => state.setQueueOpen);
  const liked = useAppStore((state) => state.library.liked);
  const recent = useAppStore((state) => state.library.recent);

  const art = proxiedArtwork(trackArtwork(current));
  const palette = useHeroPalette(art);
  const copy = heroCopy(current);

  const title = current ? copy.title : greetingFor(new Date().getHours());

  const shuffleLibrary = () => {
    const pool = liked.length ? liked : recent;
    if (!pool.length) {
      navigate({ page: 'explore' });
      return;
    }
    usePlayerStore.getState().playQueue(shuffleArray(pool), 0);
  };

  return (
    <section
      className={`home-vibe-stage ${current ? 'is-live' : 'is-idle'}`}
      style={paletteVars(palette)}
      aria-label="Listening now"
    >
      <div className="vibe-backdrop" aria-hidden="true">
        {art ? <img key={art} src={art} alt="" decoding="async" draggable={false} /> : null}
      </div>
      <div className="vibe-row">
        <div className="vibe-art">
          {art ? (
            <img key={art} src={art} alt={current?.title || ''} decoding="async" draggable={false} />
          ) : (
            <img src="./icon.png" alt="" draggable={false} />
          )}
        </div>
        <div className="vibe-copy">
          <h1 className="vibe-title" title={title}>
            {title}
          </h1>
          <div className="vibe-actions">
            <button
              type="button"
              className="vibe-play"
              onClick={() => (current ? toggle() : shuffleLibrary())}
              title={current ? undefined : 'Shuffle library'}
            >
              {current && playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
              {current && playing ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              className="vibe-radio"
              onClick={() => setQueueOpen(true)}
              title="Open playing queue"
            >
              <ListMusic size={16} />
              Queue
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Playable song cards for the locally built shelves. */
function cardsForShelf(tracks: Track[]): Card[] {
  return tracks.map((track) => ({
    type: track.type,
    id: track.id,
    title: track.title,
    subtitle: track.artists.map((artist) => artist.name).join(', '),
    thumbnail: trackArtwork(track),
    track,
    artists: track.artists,
  }));
}

/** Home revisits reuse the daily mix instead of refetching radio. */
const DISCOVER_TTL_MS = 30 * 60 * 1000;
const discoverCache = new Map<string, { shelf: ShelfType; at: number }>();

/**
 * "Made for you": Spotify-style shelves built from Auralis's own play
 * signals. "On repeat" is instant (library data); "Discover mix" fetches
 * the real YouTube radio for a rotating taste seed and keeps only songs
 * the listener has never played.
 */
function MadeForYou() {
  const library = useAppStore((state) => state.library);
  const [discover, setDiscover] = useState<ShelfType | null>(null);
  const [discoverKey, setDiscoverKey] = useState('');
  const [forYou, setForYou] = useState<ShelfType | null>(null);
  const [loading, setLoading] = useState(false);

  const cloudLiked = useCloudStore((state) => state.liked);
  const cloudHistory = useCloudStore((state) => state.history);
  const cloudRecent = useCloudStore((state) => state.recent);
  const cloudSkipped = useCloudStore((state) => state.skipped);
  const cloudSignals = useMemo<CloudSignals>(
    () => ({ liked: cloudLiked, history: cloudHistory, recent: cloudRecent, skipped: cloudSkipped }),
    [cloudLiked, cloudHistory, cloudRecent, cloudSkipped],
  );
  const profile = useMemo(() => tasteProfile(library, cloudSignals), [library, cloudSignals]);
  const repeat = onRepeatMix(profile);
  const playingLanes = usePlayerStore((state) => state.lanes);
  const tasteLanguages = useAppStore((state) => state.settings.tasteLanguages);
  const cloudUid = useCloudStore((state) => state.uid);
  // A song playing now wins; otherwise use this account's saved taste so a
  // fresh session starts in the listener's own language lane.
  const activeLanes = useMemo(
    () => (playingLanes.length ? playingLanes : tasteLanguages),
    [playingLanes, tasteLanguages],
  );
  const laneKey = `${cloudUid || 'local'}:${activeLanes.join(',') || 'all'}`;
  useEffect(() => {
    setForYou(null);
  }, [laneKey]);

  // "For you": collect radio from the listener's strongest artists and rank
  // the results by their profile affinity, so the shelf matches their taste.
  useEffect(() => {
    if (forYou || loading || !profile.topArtists.length) return;
    setLoading(true);
    void (async () => {
      const pools = [...cloudLiked, ...cloudHistory];
      const lanePool = activeLanes.length
        ? pools.filter((track) => detectLane([track]).some((lane) => activeLanes.includes(lane)))
        : pools;
      const artists = activeLanes.length
        ? profile.topArtists.filter((artist) =>
            lanePool.some((track) => track.artists[0]?.name.toLowerCase() === artist.name),
          )
        : profile.topArtists;
      const seeds = artists
        .map((artist) => lanePool.find((track) => track.artists[0]?.name.toLowerCase() === artist.name))
        .filter((track): track is Track => Boolean(track?.id))
        .slice(0, 4);
      if (!seeds.length) {
        setLoading(false);
        return;
      }
      try {
        const pages = await Promise.all(
          seeds.map((seed) => window.auralis.yt.next({ videoId: seed.id, playlistId: `RDAMVM${seed.id}` }).catch(() => null)),
        );
        const ranked = recommendTracks(pages.flatMap((page) => page?.tracks || []), profile, 12, activeLanes);
        if (ranked.length >= 4) setForYou({ title: 'For you', items: cardsForShelf(ranked) });
      } catch {
        // Optional shelf; silence keeps Home clean.
      } finally {
        setLoading(false);
      }
    })();
  }, [forYou, loading, profile, cloudLiked, cloudHistory, activeLanes]);

  useEffect(() => {
    const cacheKey = laneKey;
    if (discover && discoverKey === cacheKey) return;
    const cached = discoverCache.get(cacheKey);
    if (cached && Date.now() - cached.at < DISCOVER_TTL_MS) {
      setDiscover(cached.shelf);
      setDiscoverKey(cacheKey);
      return;
    }
    if (loading) return;
    const profileSeed = discoverSeed(profile, cloudSignals);
    if (!profileSeed) return;
    const inLane = activeLanes.length
      ? [...cloudLiked, ...cloudHistory].find((track) =>
          detectLane([track]).some((lane) => activeLanes.includes(lane)),
        )
      : undefined;
    const seed = inLane || profileSeed;
    setLoading(true);
    void (async () => {
      try {
        const result = await window.auralis.yt.next({ videoId: seed.id, playlistId: `RDAMVM${seed.id}` });
        const fresh = curateRadioTracks(result.tracks, profile, Date.now(), { lanes: activeLanes })
          .filter((track) => !profile.playedKeys.has(trackKey(track)))
          .slice(0, 12);
        if (fresh.length < 6) return;
        const shelf: ShelfType = {
          title: 'Discover mix',
          items: cardsForShelf(fresh),
        };
        discoverCache.set(cacheKey, { shelf, at: Date.now() });
        setDiscover(shelf);
        setDiscoverKey(cacheKey);
      } catch {
        // The mix is optional chrome; a failed fetch keeps Home clean.
      } finally {
        setLoading(false);
      }
    })();
  }, [profile, discover, discoverKey, laneKey, loading, activeLanes, cloudLiked, cloudHistory]);

  if (!repeat && !discover && !forYou) return null;

  return (
    <div className="made-for-you">
      {forYou ? <Shelf shelf={forYou} /> : null}
      {repeat ? <Shelf shelf={{ title: repeat.title, items: cardsForShelf(repeat.tracks) }} /> : null}
      {discover ? <Shelf shelf={discover} /> : null}
    </div>
  );
}

/** Jump Back In: the last handful of real plays, refreshed from the library. */
function QuickAccess() {
  const localRecent = useAppStore((state) => state.library.recent);
  const cloudRecent = useCloudStore((state) => state.recent);
  const cloudUid = useCloudStore((state) => state.uid);
  const refreshLibrary = useAppStore((state) => state.refreshLibrary);
  const navigate = useNavStore((state) => state.navigate);
  const [refreshing, setRefreshing] = useState(false);
  const recentAll = cloudUid && cloudRecent.length ? cloudRecent : localRecent;
  const recent = recentAll.slice(0, 6);

  if (!recent.length) return null;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshLibrary();
    } catch {
      toast('Could not refresh recents just now.', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section className="quick-access">
      <div className="section-heading quick-heading">
        <div className="quick-heading-copy">
          <div className="quick-title-row">
            <h2>Recently played</h2>
            <span className="quick-chip">Recent</span>
          </div>
        </div>
        <div className="quick-heading-actions">
          <IconButton
            label={refreshing ? 'Refreshing…' : 'Refresh recents'}
            size="sm"
            variant="surface"
            onClick={() => void refresh()}
          >
            <RotateCw size={15} className={refreshing ? 'is-spinning' : ''} />
          </IconButton>
          <button type="button" className="text-button" onClick={() => navigate({ page: 'recent' })}>
            See all ({recentAll.length})
          </button>
        </div>
      </div>
      <div className="quick-grid">
        {recent.map((track, index) => (
          <button
            type="button"
            key={track.id}
            className="quick-card"
            title={`${track.title} — ${track.artists.map((artist) => artist.name).join(', ') || 'YouTube Music'}`}
            onClick={() => usePlayerStore.getState().playQueue(recent, index)}
          >
            <Artwork src={trackArtwork(track)} alt={track.title} className="quick-art" />
            <span className="quick-text">
              <span className="quick-title">{track.title}</span>
              <span className="quick-artist">
                {track.duration > 0 ? <span className="quick-duration">{formatDuration(track.duration)}</span> : null}
                {track.duration > 0 && track.artists.length ? <span aria-hidden="true"> · </span> : null}
                {track.artists.map((artist) => artist.name).join(', ') || track.album?.name || 'YouTube Music'}
              </span>
            </span>
            <span className="quick-play">
              <Play size={15} fill="currentColor" />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function HomePage() {
  const cloudUid = useCloudStore((state) => state.uid);
  const { data, loading, error, reload } = useAsync(() => window.auralis.yt.home(), [], {
    cacheKey: `home:${cloudUid || 'local'}`,
  });
  const [extraShelves, setExtraShelves] = useState<ShelfType[]>([]);
  const [continuation, setContinuation] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const thoughtSlot = useThoughtBucket();
  const currentTrack = usePlayerStore((state) => state.current);
  const playing = usePlayerStore((state) => state.playing);
  const radioMode = usePlayerStore((state) => state.radio);
  const thought = heroThought({
    bucket: thoughtSlot,
    title: currentTrack?.title,
    artist: currentTrack?.artists[0]?.name,
    playing: Boolean(currentTrack && playing),
    paused: Boolean(currentTrack && !playing),
    radio: radioMode || Boolean(currentTrack?.radio),
    local: Boolean(currentTrack?.localPath) || currentTrack?.source === 'local',
  });

  if (loading && !data) return <PageSkeleton />;
  if (error && !data) return <ErrorPanel message={error} retry={reload} />;

  const tracks = tracksFromPage(data);
  const shelves = [...(data?.shelves || []), ...extraShelves];

  const loadMore = async () => {
    const next = continuation || data?.continuation;
    if (!next) return;
    setLoadingMore(true);
    try {
      const page = await window.auralis.yt.home(next);
      const titles = new Set(shelves.map((shelf) => shelf.title));
      setExtraShelves([...extraShelves, ...page.shelves.filter((shelf) => !shelf.title || !titles.has(shelf.title))]);
      setContinuation(page.continuation);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="page home-page">
      <HomeVibeStage thought={thought} heroTrack={tracks[0]} />

      <YourArtists />

      <QuickAccess />

      <MadeForYou />

      <div className="shelf-stack">
        {shelves.map((shelf, index) => (
          <Shelf key={`${shelf.title}-${index}`} shelf={shelf} />
        ))}
      </div>

      {data?.continuation || continuation ? (
        <div className="load-more-row">
          <Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Show more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
