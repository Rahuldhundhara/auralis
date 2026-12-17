import { useState, useEffect, useRef, useMemo } from 'react';
import { Pause, Play, Sparkles } from 'lucide-react';
import type { Card, Shelf as ShelfType, Track } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useCloudStore } from '../stores/cloud';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { toast } from '../stores/ui';
import { shuffleArray } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { prefetchTrack, tracksFromPage } from '../lib/actions';
import { withoutVideos } from '../lib/shelves';
import { Artwork, Button, ErrorPanel, IconButton, PageSkeleton } from '../components/primitives';
import { taglineForTrack } from '../lib/vibeTagline';
import { extractAverageColor } from '../lib/artColor';
import { artworkBackground, trackThumbnail } from '../lib/image';
import { Shelf } from '../components/MediaCard';
import { useTranslation } from '../lib/i18n';
import {
  fetchPersonalizedAlbums,
  fetchPersonalizedArtists,
  fetchPersonalizedTracks,
  fetchSimilarArtists,
  fetchTrendingInGenres,
  trackCard,
} from '../lib/personalized';
import { fetchTrendingNow } from '../lib/trending';

function uniqueTracks<T extends { id: string }>(tracks: T[]): T[] {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
}

/** Fill artist cards that lost their photo with artwork from Home's shelves. */
function withArtistArt(cards: Card[] | undefined, shelves: ShelfType[]): Card[] {
  if (!cards?.length) return [];
  const byId = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const shelf of shelves) {
    for (const card of shelf.items || []) {
      if ((card.type !== 'artist' && card.type !== 'profile') || !card.thumbnail) continue;
      const id = (card.browseId || card.id || '').trim();
      if (id) byId.set(id, card.thumbnail);
      byName.set(card.title.trim().toLowerCase(), card.thumbnail);
    }
  }
  return cards.map((card) => {
    if (card.thumbnail) return card;
    const id = (card.browseId || card.id || '').trim();
    const thumbnail = byId.get(id) || byName.get(card.title.trim().toLowerCase());
    return thumbnail ? { ...card, thumbnail } : card;
  });
}

function TrackShelf({ title, tracks }: { title: string; tracks: Track[] }) {
  if (!tracks.length) return null;
  const items = tracks.map((track) => trackCard(track));
  return <Shelf shelf={{ title, items, style: 'carousel' }} />;
}

/* ------------------------------------------------------------------ */
/* Dynamic music-reactive hero banner                                 */
/* ------------------------------------------------------------------ */

function DynamicHero({ tracks }: { tracks: Track[] }) {
  const current = usePlayerStore((state) => state.current);
  const playing = usePlayerStore((state) => state.playing);
  const [artColor, setArtColor] = useState<{ r: number; g: number; b: number }>({ r: 16, g: 185, b: 129 });
  const [tagline, setTagline] = useState("This one's for you.");
  const prevIdRef = useRef<string>('');

  useEffect(() => {
    const activeTrack = current || tracks[0];
    const activeArt = trackThumbnail(activeTrack);
    const signature = `${activeTrack?.id || ''}:${activeArt || ''}`;
    if (signature === prevIdRef.current) return;
    prevIdRef.current = signature;

    if (activeArt) {
      extractAverageColor(activeArt).then((color) => {
        if (color) setArtColor({ r: color.r, g: color.g, b: color.b });
      });
    }
    setTagline(taglineForTrack(activeTrack));
  }, [current?.id, current?.thumbnail, tracks]);

  const featured = current || tracks[0] || null;
  const featuredArt = trackThumbnail(featured);
  const artwork = artworkBackground(featuredArt);
  const artistLine = featured?.artists?.map((a) => a.name).join(' • ') || 'Auralis';
  const albumLine = featured?.album?.name && featured.album.name !== featured.title ? featured.album.name : null;

  const hexColor = `rgb(${artColor.r}, ${artColor.g}, ${artColor.b})`;
  const hexColorDim = `rgba(${artColor.r}, ${artColor.g}, ${artColor.b}, 0.35)`;
  const hexColorDeep = `rgba(${Math.round(artColor.r * 0.35)}, ${Math.round(artColor.g * 0.35)}, ${Math.round(artColor.b * 0.35)}, 0.92)`;

  const playPause = () => {
    const state = usePlayerStore.getState();
    if (state.current) {
      state.toggle();
      return;
    }
    const list = tracks;
    if (list.length) {
      usePlayerStore.getState().playQueue(list, 0);
    } else {
      toast('Nothing to play yet — open Explore and pick a song.', 'info');
    }
  };

  return (
    <section
      className="dynamic-hero"
      aria-label="Featured music"
      style={{
        // @ts-ignore
        '--art-color': hexColor,
        '--art-color-dim': hexColorDim,
        '--art-color-deep': hexColorDeep,
      }}
    >
      <div
        className="dynamic-hero-backdrop"
        style={{
          backgroundImage: artwork || 'none',
          backgroundColor: hexColorDeep,
        }}
        aria-hidden="true"
      />
      <div className="dynamic-hero-shade" aria-hidden="true" />

      <div className="dynamic-hero-content">
        <div className="dynamic-hero-art-wrap">
          <Artwork
            src={featuredArt}
            alt={featured?.title || 'Current track'}
            className="dynamic-hero-art"
            eager
          />
        </div>
        <div className="dynamic-hero-text">
          <span className="dynamic-tagline">{tagline}</span>
          <h1 className="dynamic-title">{featured?.title || 'Select a song to start'}</h1>
          <p className="dynamic-artist">{artistLine}</p>
          {albumLine ? <p className="dynamic-album">{albumLine}</p> : null}
          <div className="dynamic-hero-actions">
            <button
              type="button"
              className="dynamic-play-btn"
              onClick={playPause}
              aria-label={playing ? 'Pause' : 'Play'}
              data-playing={playing ? 'true' : 'false'}
            >
              {playing ? (
                <><Pause size={16} fill="currentColor" />Pause</>
              ) : (
                <><Play size={16} fill="currentColor" />Play</>
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Jump back in grid                                                   */
/* ------------------------------------------------------------------ */

function QuickAccess({ recent }: { recent: Track[] }) {
  const navigate = useNavStore((state) => state.navigate);
  const items = recent.slice(0, 6);

  if (!items.length) return null;

  const createMix = () => {
    const library = useAppStore.getState().library;
    const downloaded = library.downloads.filter((item) => item.status === 'done').map((item) => item.track);
    const cloud = useCloudStore.getState();
    const likedPool = cloud.uid ? cloud.liked : library.liked;
    const pool = uniqueTracks([...likedPool, ...recent, ...downloaded]);
    if (!pool.length) {
      toast('Play or like a few songs first, then Auralis can build a mix.', 'info');
      navigate({ page: 'explore' });
      return;
    }
    const mix = shuffleArray(pool).slice(0, 40);
    usePlayerStore.getState().playQueue(mix, 0);
    toast(`Created a ${mix.length}-song mix from your library.`, 'success');
  };

  return (
    <section className="jump-back-section">
      <div className="jump-back-head">
        <div>
          <div className="jump-back-title">
            <h2>Jump Back In</h2>
            <span className="jump-back-badge">Recent</span>
          </div>
          <p className="jump-back-sub">Pick up right where you left your headphones</p>
        </div>
        <div className="jump-back-actions">
          <button
            type="button"
            className="sync-btn"
            onClick={() => toast('Syncing your Auralis library...', 'info')}
          >
            Sync YouTube Library
          </button>
          <Button variant="ghost" size="sm" icon={<Sparkles size={15} />} onClick={createMix}>
            Create a Mix
          </Button>
        </div>
      </div>
      <div className="jump-back-grid">
        {items.map((track, index) => (
          <div
            key={track.id}
            className="jump-back-card"
            onPointerEnter={() => prefetchTrack(track)}
            onPointerDown={() => prefetchTrack(track)}
            onClick={() => usePlayerStore.getState().playQueue(items, index)}
          >
            <Artwork src={trackThumbnail(track)} alt={track.title} className="jump-back-cover" />
            <div className="jump-back-meta">
              <h4>{track.title}</h4>
              <p>{track.artists.map((a) => a.name).join(', ')}</p>
              <span className="sub">{track.duration > 0 ? `${Math.floor(track.duration / 60)}:${String(track.duration % 60).padStart(2, '0')}` : ''} • Track</span>
            </div>
            <button
              type="button"
              className="jump-back-play"
              onClick={(e) => {
                e.stopPropagation();
                usePlayerStore.getState().playQueue(items, index);
              }}
              aria-label={`Play ${track.title}`}
            >
              <Play size={16} fill="currentColor" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function HomePage() {
  const { data, loading, error, reload } = useAsync(() => window.auralis.yt.home(), []);
  const { data: charts } = useAsync(() => window.auralis.yt.charts(), []);
  const { data: newReleases } = useAsync(() => window.auralis.yt.newReleases(), []);
  const [extraShelves, setExtraShelves] = useState<ShelfType[]>([]);
  const [continuation, setContinuation] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const localRecent = useAppStore((state) => state.library.recent);
  const cloudRecent = useCloudStore((state) => state.recent);
  const recent = cloudRecent.length ? cloudRecent : localRecent;
  const personalization = useAppStore((state) => state.settings.personalization);
  const { t } = useTranslation();

  const {
    data: favoriteArtistsCards,
    loading: artistsLoading,
  } = useAsync(
    () =>
      personalization.onboardingCompleted
        ? fetchPersonalizedArtists(personalization.favoriteArtists)
        : Promise.resolve<Card[]>([]),
    [personalization.onboardingCompleted, personalization.favoriteArtists],
  );
  const {
    data: tasteTracks,
    loading: tasteLoading,
  } = useAsync(
    () =>
      personalization.onboardingCompleted
        ? fetchPersonalizedTracks(
            personalization.preferredGenres,
            [],
            personalization.preferredLanguages,
          )
        : Promise.resolve<Track[]>([]),
    [
      personalization.onboardingCompleted,
      personalization.preferredGenres,
      personalization.preferredLanguages,
    ],
  );
  const {
    data: similarArtistsCards,
    loading: similarLoading,
  } = useAsync(
    () =>
      personalization.onboardingCompleted
        ? fetchSimilarArtists(
            personalization.preferredGenres,
            personalization.favoriteArtists,
            personalization.preferredLanguages,
          )
        : Promise.resolve<Card[]>([]),
    [
      personalization.onboardingCompleted,
      personalization.preferredGenres,
      personalization.preferredLanguages,
      personalization.favoriteArtists,
    ],
  );
  const {
    data: recommendedTracks,
    loading: recommendedLoading,
  } = useAsync(
    () =>
      personalization.onboardingCompleted
        ? fetchPersonalizedTracks(
            personalization.preferredGenres,
            personalization.favoriteArtists,
            personalization.preferredLanguages,
          )
        : Promise.resolve<Track[]>([]),
    [
      personalization.onboardingCompleted,
      personalization.preferredGenres,
      personalization.preferredLanguages,
      personalization.favoriteArtists,
    ],
  );
  const {
    data: trendingTracks,
    loading: trendingLoading,
    reload: reloadTrendingTracks,
  } = useAsync(
    () =>
      personalization.onboardingCompleted
        ? fetchTrendingInGenres(
            personalization.preferredGenres,
            personalization.preferredLanguages,
          )
        : Promise.resolve<Track[]>([]),
    [
      personalization.onboardingCompleted,
      personalization.preferredGenres,
      personalization.preferredLanguages,
    ],
  );
  const {
    data: personalizedReleases,
    loading: releasesLoading,
  } = useAsync(
    () =>
      personalization.onboardingCompleted
        ? fetchPersonalizedAlbums(
            personalization.preferredGenres,
            personalization.favoriteArtists,
            personalization.preferredLanguages,
          )
        : Promise.resolve<Card[]>([]),
    [
      personalization.onboardingCompleted,
      personalization.preferredGenres,
      personalization.preferredLanguages,
      personalization.favoriteArtists,
    ],
  );
  const {
    data: trendingNow,
    reload: reloadTrendingNow,
  } = useAsync(() => fetchTrendingNow(), []);

  // Home stays mounted while navigating. Refresh chart data periodically and
  // whenever the window comes back into focus so the row follows the live
  // charts instead of freezing on whatever was hot at launch.
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void reloadTrendingNow();
    };
    const timer = window.setInterval(refresh, 5 * 60_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [reloadTrendingNow]);

  useEffect(() => {
    if (!personalization.onboardingCompleted) return;
    const timer = window.setInterval(() => void reloadTrendingTracks(), 15 * 60_000);
    return () => window.clearInterval(timer);
  }, [personalization.onboardingCompleted, reloadTrendingTracks]);

  // Warm the first few chart tracks once the row is populated so the first
  // play click does not have to start from a cold stream resolution.
  useEffect(() => {
    const warm = trendingNow?.tracks?.slice(0, 4) || [];
    if (!warm.length) return;
    const timers = warm.map((track, index) =>
      window.setTimeout(() => prefetchTrack(track), 900 + index * 700),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [trendingNow]);

  const personalizedLoading =
    artistsLoading ||
    tasteLoading ||
    similarLoading ||
    recommendedLoading ||
    trendingLoading ||
    releasesLoading;

  const tracks = useMemo(
    () => tracksFromPage(data).filter((track) => !track.isVideo && track.type !== 'video'),
    [data],
  );
  const quickRecent = useMemo(
    () => (recent.length ? uniqueTracks([...recent, ...tracks]) : tracks),
    [recent, tracks],
  );
  const shelves = useMemo(() => {
    const hotShelves = charts
      ? charts.shelves
          .slice(0, 1)
          .map((shelf) => ({ ...shelf, title: 'Hot Picks Worldwide', subtitle: 'Top tracks across the globe right now' }))
      : [];
    const trendyShelves = newReleases
      ? newReleases.shelves
          .slice(0, 1)
          .map((shelf) => ({ ...shelf, title: 'Trendy Right Now', subtitle: 'New releases landing globally' }))
      : [];
    return withoutVideos([...hotShelves, ...trendyShelves, ...(data?.shelves || []), ...extraShelves]);
  }, [charts, newReleases, data, extraShelves]);
  const favoriteArtistItems = useMemo(
    () => withArtistArt(favoriteArtistsCards, shelves),
    [favoriteArtistsCards, shelves],
  );
  const similarArtistItems = useMemo(
    () => withArtistArt(similarArtistsCards, shelves),
    [similarArtistsCards, shelves],
  );
  const trendingNowItems = useMemo(
    () => (trendingNow?.tracks || []).map((track) => trackCard(track, "What's HOT!")),
    [trendingNow],
  );

  if (loading && !data) return <PageSkeleton />;
  if (error && !data) return <ErrorPanel message={error} retry={reload} />;

  const loadMore = async () => {
    const next = continuation || data?.continuation;
    if (!next) return;
    setLoadingMore(true);
    try {
      const page = await window.auralis.yt.home(next);
      const titles = new Set(shelves.map((shelf) => shelf.title));
      const nextShelves = withoutVideos(page.shelves).filter((shelf) => !shelf.title || !titles.has(shelf.title));
      setExtraShelves([...extraShelves, ...nextShelves]);
      setContinuation(page.continuation);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="page home-page">
      <DynamicHero tracks={tracks.length ? tracks : recent} />

      <QuickAccess recent={quickRecent} />

      <div className="shelf-stack">
        {trendingNowItems.length ? (
          <Shelf
            shelf={{
              title: t('home.trendingNow'),
              subtitle: 'Auto-updating live charts • Worldwide + India',
              items: trendingNowItems,
              style: 'carousel',
              endpoint: trendingNow?.endpoint,
              allowVideoTracks: true,
              className: 'trending-shelf',
              seeAllLabel: 'See All',
            }}
          />
        ) : null}
        {personalization.onboardingCompleted ? (
          <>
            {favoriteArtistsCards?.length ? (
              <Shelf
                shelf={{
                  title: t('home.yourFavouriteArtists'),
                  items: favoriteArtistItems,
                  style: 'grid',
                }}
              />
            ) : null}
            <TrackShelf title={t('home.basedOnYourTaste')} tracks={tasteTracks || []} />
            {similarArtistsCards?.length ? (
              <Shelf
                shelf={{
                  title: t('home.discoverSimilarArtists'),
                  items: similarArtistItems,
                  style: 'grid',
                }}
              />
            ) : null}
            <TrackShelf title={t('home.recommendedForYou')} tracks={recommendedTracks || []} />
            {personalizedReleases?.length ? (
              <Shelf
                shelf={{
                  title: t('home.newReleasesForYou'),
                  subtitle: 'Fresh releases from your artists, languages and genres',
                  items: personalizedReleases,
                  style: 'carousel',
                }}
              />
            ) : null}
            <TrackShelf title={t('home.trendingInYourGenres')} tracks={trendingTracks || []} />
            {personalizedLoading && (
              <div className="shelf-row" style={{ opacity: 0.5, pointerEvents: 'none' }}>
                <span className="skeleton" style={{ width: 120, height: 20, display: 'inline-block', marginRight: 12 }} />
                <span className="skeleton" style={{ width: 200, height: 16, display: 'inline-block' }} />
              </div>
            )}
          </>
        ) : (
          <>
            {shelves.map((shelf, index) => {
              const isTrending = shelf.title === 'Trendy Right Now' || shelf.title === 'Hot Picks Worldwide';
              return (
                <Shelf
                  key={`${shelf.title}-${index}`}
                  shelf={shelf}
                  row={isTrending}
                  maxItems={isTrending ? 20 : undefined}
                />
              );
            })}
          </>
        )}
      </div>

      {!personalization.onboardingCompleted && (data?.continuation || continuation) ? (
        <div className="load-more-row">
          <Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Show more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
