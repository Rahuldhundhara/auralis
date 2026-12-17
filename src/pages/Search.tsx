import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import {
  ArrowRight,
  Clock3,
  Disc3,
  Flame,
  Headphones,
  Heart,
  LayoutGrid,
  ListMusic,
  Music2,
  Play,
  Podcast,
  Search,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import type { Card, PersonalizationPreferences, SearchResults } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { toast } from '../stores/ui';
import { useAsync } from '../lib/useAsync';
import { openCard, playCard, prefetchTrack } from '../lib/actions';
import { formatDuration } from '../lib/format';
import { genreVisual } from '../lib/genres';
import {
  languageQueryName,
  sortCardsByPreference,
  sortTracksByPreference,
} from '../lib/personalized';
import { Artwork, Button, EmptyState, ErrorPanel, PageSkeleton } from '../components/primitives';
import { Shelf } from '../components/MediaCard';
import { TrackList } from '../components/TrackList';
import { SearchField } from '../components/SearchField';

type SearchIcon = ComponentType<{ size?: number | string; className?: string }>;

/** Order and icons mirror the reference filter row; colours stay on-brand. */
const FILTER_META: Array<{ label: string; icon: SearchIcon }> = [
  { label: 'All', icon: LayoutGrid },
  { label: 'Songs', icon: Music2 },
  { label: 'Albums', icon: Disc3 },
  { label: 'Artists', icon: UserRound },
  { label: 'Playlists', icon: ListMusic },
  { label: 'Podcasts', icon: Podcast },
];
const FILTERS = FILTER_META.map((item) => item.label);
const FILTER_KEYS: Record<string, string | undefined> = {
  All: undefined,
  Songs: 'songs',
  Albums: 'albums',
  Artists: 'artists',
  Playlists: 'playlists',
  Podcasts: 'podcasts',
};

const SEARCH_CATEGORIES: Array<{
  label: string;
  hint: string;
  query: string;
  icon: SearchIcon;
  tone: string;
}> = [
  { label: 'Songs', hint: 'Hits & deep cuts', query: 'trending songs', icon: Music2, tone: 'emerald' },
  { label: 'Artists', hint: 'Your next favourite', query: 'popular artists', icon: UserRound, tone: 'mint' },
  { label: 'Albums', hint: 'Full-length listens', query: 'new albums', icon: Disc3, tone: 'forest' },
  { label: 'Playlists', hint: 'Ready-made moods', query: 'chill playlists', icon: ListMusic, tone: 'lime' },
  { label: 'Podcasts', hint: 'Stories & shows', query: 'podcasts', icon: Podcast, tone: 'emerald' },
  { label: 'Lo-fi', hint: 'Study & unwind', query: 'lo-fi beats', icon: Headphones, tone: 'mint' },
  { label: 'Bollywood', hint: 'Desi hits', query: 'bollywood hits', icon: Flame, tone: 'forest' },
  { label: 'Romance', hint: 'Feel everything', query: 'romantic songs', icon: Heart, tone: 'lime' },
];

const SEARCH_PROMPTS = ['Arijit Singh', 'Lo-fi beats', 'Punjabi hits', 'Late night'];
const SEARCH_HISTORY_PREVIEW = 6;

type SearchCategory = (typeof SEARCH_CATEGORIES)[number];

function capitalize(value: string): string {
  return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function personalizedCategories(prefs: PersonalizationPreferences): SearchCategory[] {
  if (!prefs.onboardingCompleted) return SEARCH_CATEGORIES;
  const tones = ['emerald', 'mint', 'forest', 'lime'];
  const items: SearchCategory[] = [];
  const seen = new Set<string>();
  const push = (item: SearchCategory) => {
    const key = item.label.trim().toLowerCase();
    if (!key || seen.has(key) || items.length >= 8) return;
    seen.add(key);
    items.push(item);
  };

  prefs.favoriteArtists.slice(0, 3).forEach((artist, index) => {
    push({
      label: artist.name,
      hint: 'From your artists',
      query: artist.name,
      icon: UserRound,
      tone: tones[index % tones.length],
    });
  });
  prefs.preferredGenres.slice(0, 3).forEach((genre, index) => {
    push({
      label: genre,
      hint: 'In your genres',
      query: `${genre} songs`,
      icon: genreVisual(genre).icon as SearchIcon,
      tone: tones[(index + 1) % tones.length],
    });
  });
  prefs.preferredLanguages.slice(0, 2).forEach((code, index) => {
    const language = capitalize(languageQueryName(code));
    push({
      label: language,
      hint: 'In your language',
      query: `${language.toLowerCase()} songs`,
      icon: Headphones,
      tone: tones[(index + 2) % tones.length],
    });
  });
  SEARCH_CATEGORIES.forEach(push);
  return items;
}

function searchPrompts(prefs: PersonalizationPreferences): string[] {
  if (!prefs.onboardingCompleted) return SEARCH_PROMPTS;
  const prompts: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const key = value.trim().toLowerCase();
    if (!key || seen.has(key) || prompts.length >= 4) return;
    seen.add(key);
    prompts.push(value.trim());
  };
  prefs.favoriteArtists.slice(0, 2).forEach((artist) => push(artist.name));
  prefs.preferredGenres.slice(0, 1).forEach((genre) => push(`${genre} hits`));
  prefs.preferredLanguages
    .slice(0, 1)
    .forEach((code) => push(`${capitalize(languageQueryName(code))} songs`));
  SEARCH_PROMPTS.forEach(push);
  return prompts;
}

function TopResult({ card }: { card: Card }) {
  const round = card.type === 'artist';
  const playable = Boolean(card.track) || ['song', 'album', 'playlist', 'episode'].includes(card.type);
  return (
    <div
      className="top-result search-spotlight"
      onMouseEnter={() => prefetchTrack(card.track)}
      onPointerDown={() => prefetchTrack(card.track)}
      onClick={() => openCard(card)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openCard(card);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <span className="search-spotlight-glow" aria-hidden="true" />
      <Artwork src={card.thumbnail} alt={card.title} round={round} eager className="top-result-art search-spotlight-art" />
      <div className="top-result-text">
        <span className="search-spotlight-kicker">
          <span className="search-spotlight-dot" aria-hidden="true" /> Top result
        </span>
        <span className="search-spotlight-type">{card.type}</span>
        <h2>{card.title}</h2>
        <p>{card.subtitle || card.type}</p>
        {card.track?.duration ? <span className="top-result-duration">{formatDuration(card.track.duration)}</span> : null}
      </div>
      {playable ? (
        <button
          type="button"
          className="top-result-play search-spotlight-play"
          aria-label={`Play ${card.title}`}
          onPointerDown={(event) => {
            event.stopPropagation();
            prefetchTrack(card.track);
          }}
          onClick={(event) => {
            event.stopPropagation();
            prefetchTrack(card.track);
            void playCard(card);
          }}
        >
          <Play size={24} fill="currentColor" />
        </button>
      ) : null}
    </div>
  );
}

function SearchPanelHead({
  icon: Icon,
  title,
  count,
  action,
}: {
  icon: SearchIcon;
  title: string;
  count?: number;
  action?: ReactNode;
}) {
  return (
    <div className="search-panel-head">
      <span className="search-panel-icon"><Icon size={15} /></span>
      <h2>{title}</h2>
      {typeof count === 'number' ? <span className="search-panel-count">{count}</span> : null}
      {action ? <span className="search-panel-action">{action}</span> : null}
    </div>
  );
}

function SearchLanding() {
  const history = useAppStore((state) => state.library.searchHistory);
  const clearSearchHistory = useAppStore((state) => state.clearSearchHistory);
  const removeSearchHistory = useAppStore((state) => state.removeSearchHistory);
  const personalization = useAppStore((state) => state.settings.personalization);
  const navigate = useNavStore((state) => state.navigate);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const visibleHistory = showAllHistory ? history : history.slice(0, SEARCH_HISTORY_PREVIEW);
  const categories = useMemo(() => personalizedCategories(personalization), [personalization]);
  const prompts = useMemo(() => searchPrompts(personalization), [personalization]);
  const isPersonalized = personalization.onboardingCompleted;

  return (
    <div className="search-landing search-landing-v2">
      <section className="search-landing-hero">
        <div className="search-hero-copy">
          <span className="eyebrow">
            <Sparkles size={14} /> Search Auralis
          </span>
          <h1>Find your next favourite.</h1>
          <p>Songs, albums, artists, playlists and podcasts — start with a name or a mood.</p>
          <SearchField large />
          <div className="search-hero-prompts">
            <span className="search-hero-prompts-label">Try</span>
            {prompts.map((prompt) => (
              <button
                type="button"
                key={prompt}
                className="search-hero-prompt"
                onClick={() => navigate({ page: 'search', q: prompt })}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
        <div className="search-hero-visual" aria-hidden="true">
          <span className="search-orbit search-orbit-outer" />
          <span className="search-orbit search-orbit-inner" />
          <span className="search-signal">
            <span /><span /><span /><span /><span />
          </span>
          <span className="search-float search-float-a"><Music2 size={16} /></span>
          <span className="search-float search-float-b"><Disc3 size={16} /></span>
          <span className="search-float search-float-c"><Headphones size={16} /></span>
        </div>
      </section>

      <div className="search-landing-body">
        <section className="search-browse-section">
          <div className="search-browse-heading">
            <div>
              <span className="eyebrow">{isPersonalized ? 'For your taste' : 'Browse all'}</span>
              <h2>Quick starts</h2>
            </div>
            <span className="search-browse-meta">9 ways in</span>
          </div>
          <div className="search-category-grid">
            {categories.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  type="button"
                  key={item.label}
                  className={`search-category-tile tone-${item.tone}`}
                  onClick={() => navigate({ page: 'search', q: item.query })}
                >
                  <span className="search-category-icon"><Icon size={18} /></span>
                  <span className="search-category-copy">
                    <strong>{item.label}</strong>
                    <span>{item.hint}</span>
                  </span>
                  <ArrowRight size={15} className="search-category-arrow" />
                </button>
              );
            })}
            <button
              type="button"
              className="search-category-tile search-category-surprise"
              onClick={() => {
                const pick = categories[Math.floor(Math.random() * categories.length)];
                navigate({ page: 'search', q: pick.query });
              }}
            >
              <span className="search-category-icon"><Sparkles size={18} /></span>
              <span className="search-category-copy">
                <strong>Surprise me</strong>
                <span>A random rabbit hole</span>
              </span>
              <ArrowRight size={15} className="search-category-arrow" />
            </button>
          </div>
        </section>

        <aside className="search-history-section">
          <div className="search-history-heading">
            <div>
              <span className="eyebrow">History</span>
              <h2>Recent searches</h2>
            </div>
            {history.length ? (
              <button
                type="button"
                className="search-history-clear"
                onClick={() => {
                  setShowAllHistory(false);
                  void clearSearchHistory();
                }}
              >
                <X size={13} /> Clear
              </button>
            ) : null}
          </div>

          {history.length ? (
            <>
              <div className="search-history-list">
                {visibleHistory.map((query, index) => (
                  <div className="search-history-row" key={query}>
                    <button
                      type="button"
                      className="search-history-query"
                      onClick={() => navigate({ page: 'search', q: query })}
                    >
                      <span className="search-history-number">{String(index + 1).padStart(2, '0')}</span>
                      <span className="search-history-text">{query}</span>
                      <ArrowRight size={14} className="search-history-arrow" />
                    </button>
                    <button
                      type="button"
                      className="search-history-remove"
                      aria-label={`Remove ${query} from recent searches`}
                      onClick={() => void removeSearchHistory(query)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
              {history.length > SEARCH_HISTORY_PREVIEW ? (
                <button
                  type="button"
                  className="search-history-more"
                  onClick={() => setShowAllHistory((current) => !current)}
                >
                  {showAllHistory ? 'Show less' : `View all ${history.length} searches`}
                </button>
              ) : null}
            </>
          ) : (
            <div className="search-history-empty">
              <span className="search-history-empty-icon"><Clock3 size={19} /></span>
              <strong>Nothing here yet</strong>
              <span>Your latest searches will appear here.</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

export function SearchPage({ q, filter: initialFilter }: { q?: string; filter?: string }) {
  const query = (q || '').trim();
  const [filter, setFilter] = useState<string>(initialFilter && FILTERS.includes(initialFilter as any) ? initialFilter : 'All');
  const [extra, setExtra] = useState<SearchResults | null>(null);
  const [continuation, setContinuation] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const addHistory = useAppStore((state) => state.addSearchHistory);
  const personalization = useAppStore((state) => state.settings.personalization);
  const key = FILTER_KEYS[filter];
  // SearchPage is kept alive across top-bar searches now. A new query must
  // still start from the requested filter instead of inheriting the previous
  // result tab.
  useEffect(() => {
    setFilter(initialFilter && FILTERS.includes(initialFilter as any) ? initialFilter : 'All');
  }, [query, initialFilter]);
  const { data, loading, error, reload, setData } = useAsync<SearchResults>(
    () => (query ? window.auralis.yt.search(query, key) : Promise.resolve({ songs: [], videos: [], albums: [], artists: [], playlists: [], podcasts: [], episodes: [], profiles: [] })),
    [query, key],
  );

  useEffect(() => {
    if (query) void addHistory(query);
    setData(undefined);
    setExtra(null);
    setContinuation(undefined);
  }, [query, key, addHistory, setData]);

  const results = useMemo(() => {
    if (!data) return undefined;
    const merged = !extra
      ? data
      : {
          ...data,
          songs: [...data.songs, ...extra.songs],
          videos: [...data.videos, ...extra.videos],
          albums: dedupeCards([...data.albums, ...extra.albums]),
          artists: dedupeCards([...data.artists, ...extra.artists]),
          playlists: dedupeCards([...data.playlists, ...extra.playlists]),
          podcasts: dedupeCards([...data.podcasts, ...extra.podcasts]),
          episodes: [...data.episodes, ...extra.episodes],
        };
    if (!personalization.onboardingCompleted) return merged;
    return {
      ...merged,
      songs: sortTracksByPreference(merged.songs, personalization),
      albums: sortCardsByPreference(merged.albums, personalization),
      artists: sortCardsByPreference(merged.artists, personalization),
      playlists: sortCardsByPreference(merged.playlists, personalization),
    };
  }, [data, extra, personalization]);

  // A video-backed song is still a valid playable top result — keep it so the
  // spotlight is present for every populated search, not just album results.
  const topResult =
    results?.top && (results.top.type !== 'video' || results.top.track) ? results.top : undefined;
  const filterCounts = useMemo<Record<string, number>>(
    () => ({
      All: results
        ? results.songs.length + results.albums.length + results.artists.length + results.playlists.length + results.podcasts.length + results.episodes.length
        : 0,
      Songs: results?.songs.length ?? 0,
      Albums: results?.albums.length ?? 0,
      Artists: results?.artists.length ?? 0,
      Playlists: results?.playlists.length ?? 0,
      Podcasts: results?.podcasts.length ?? 0,
    }),
    [results],
  );

  // Resolve the first few likely results while the user is scanning the page.
  // The bridge deduplicates these with the click's resolve call, so the common
  // first/second-row click starts audio without waiting for yt-dlp. Keep this
  // small: the main process caches URLs and ignores duplicate requests.
  useEffect(() => {
    if (!results) return;
    const candidates = [
      topResult?.track,
      ...results.songs.slice(0, 3),
      ...results.episodes.slice(0, 2),
    ].filter((track): track is NonNullable<typeof track> => Boolean(track?.id));
    const seen = new Set<string>();
    const unique = [];
    for (const track of candidates) {
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      unique.push(track);
      if (unique.length === 3) break;
    }
    if (!unique.length) return;
    const timers = unique.map((track, index) => window.setTimeout(() => prefetchTrack(track), 120 + index * 90));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [results, topResult]);

  if (!query) return <SearchLanding />;

  const loadMore = async () => {
    const next = continuation || data?.continuation;
    if (!next || loadingMore || loading || !data) return;
    setLoadingMore(true);
    try {
      const page = await window.auralis.yt.search(query, key, next);
      setExtra((current) => {
        if (!current) return page;
        return {
          ...current,
          songs: [...current.songs, ...page.songs],
          videos: [...current.videos, ...page.videos],
          albums: dedupeCards([...current.albums, ...page.albums]),
          artists: dedupeCards([...current.artists, ...page.artists]),
          playlists: dedupeCards([...current.playlists, ...page.playlists]),
          podcasts: dedupeCards([...current.podcasts, ...page.podcasts]),
          episodes: [...current.episodes, ...page.episodes],
        };
      });
      setContinuation(page.continuation);
    } catch (error: any) {
      toast(`Could not load more results: ${error?.message || error}`, 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  const resultCount = results
    ? results.songs.length + results.albums.length + results.artists.length + results.playlists.length + results.podcasts.length + results.episodes.length
    : 0;
  const hasAny = resultCount > 0;

  return (
    <div className="page search-page">
      <header className="page-hero search-hero search-results-hero">
        <span className="eyebrow"><Search size={13} /> Search results</span>
        <h1>{query}</h1>
        <p>
          {results
            ? `${resultCount} ${resultCount === 1 ? 'result' : 'results'} across YouTube Music`
            : 'Searching YouTube Music…'}
        </p>
      </header>

      <div className="search-filter-row" role="tablist" aria-label="Search filters">
        {FILTER_META.map((item) => {
          const Icon = item.icon;
          const selected = filter === item.label;
          return (
            <button
              type="button"
              role="tab"
              key={item.label}
              aria-selected={selected}
              className={`search-filter-pill ${selected ? 'is-selected' : ''}`}
              onClick={() => setFilter(item.label)}
            >
              <span className="search-filter-icon"><Icon size={14} /></span>
              <span>{item.label}</span>
              <span className="search-filter-count">{filterCounts[item.label] ?? 0}</span>
            </button>
          );
        })}
      </div>

      {loading && !results ? <PageSkeleton /> : null}
      {error && !results ? <ErrorPanel message={error} retry={reload} /> : null}

      {results && !hasAny ? (
        <EmptyState
          icon={<Search size={26} />}
          title="No results found"
          message="Check the spelling or try a different search."
          action={<Button variant="outline" onClick={() => setFilter('All')}>Search everything</Button>}
        />
      ) : null}

      {results && hasAny ? (
        <div className="search-results">
          {filter === 'All' && topResult ? (
            <div className="search-top-layout search-hero-split">
              <TopResult card={topResult} />
              {results.songs.length ? (
                <section className="top-songs search-songs-panel">
                  <div className="section-heading">
                    <div className="search-panel-title">
                      <span className="search-panel-icon"><Music2 size={14} /></span>
                      <h2>Songs</h2>
                      <span className="search-panel-count">{results.songs.length}</span>
                    </div>
                    <button type="button" className="text-button" onClick={() => setFilter('Songs')}>
                      Show all <ArrowRight size={13} />
                    </button>
                  </div>
                  <TrackList tracks={results.songs.slice(0, 5)} showArt showAlbum={false} compact />
                </section>
              ) : null}
            </div>
          ) : null}

          {filter === 'Songs' ? (
            <section className="search-section-panel">
              <SearchPanelHead icon={Music2} title="Songs" count={results.songs.length} />
              <div className="shelf-list-card">
                <TrackList tracks={results.songs} showArt showAlbum />
              </div>
            </section>
          ) : null}

          {filter === 'All' || filter === 'Albums' ? (
            results.albums.length ? (
              <section className="search-section-panel">
                <Shelf
                  shelf={{
                    title: 'Albums',
                    subtitle: `${results.albums.length} results`,
                    items: results.albums,
                    style: 'grid',
                    className: 'search-shelf',
                  }}
                  grid
                />
              </section>
            ) : null
          ) : null}
          {filter === 'All' || filter === 'Artists' ? (
            results.artists.length ? (
              <section className="search-section-panel">
                <Shelf
                  shelf={{
                    title: 'Artists',
                    subtitle: `${results.artists.length} results`,
                    items: results.artists,
                    style: 'grid',
                    className: 'search-shelf',
                  }}
                  grid
                />
              </section>
            ) : null
          ) : null}
          {filter === 'All' || filter === 'Playlists' ? (
            results.playlists.length ? (
              <section className="search-section-panel">
                <Shelf
                  shelf={{
                    title: 'Playlists',
                    subtitle: `${results.playlists.length} results`,
                    items: results.playlists,
                    style: 'grid',
                    className: 'search-shelf',
                  }}
                  grid
                />
              </section>
            ) : null
          ) : null}
          {filter === 'All' || filter === 'Podcasts' ? (
            results.podcasts.length ? (
              <section className="search-section-panel">
                <Shelf
                  shelf={{
                    title: 'Podcasts',
                    subtitle: `${results.podcasts.length} results`,
                    items: results.podcasts,
                    style: 'grid',
                    className: 'search-shelf',
                  }}
                  grid
                />
              </section>
            ) : null
          ) : null}
          {filter === 'All' || filter === 'Podcasts' ? (
            results.episodes.length ? (
              <section className="search-episodes search-section-panel">
                <SearchPanelHead icon={Headphones} title="Episodes" count={results.episodes.length} />
                <div className="shelf-list-card">
                  <TrackList tracks={results.episodes} showArt showAlbum={false} />
                </div>
              </section>
            ) : null
          ) : null}

          {data?.continuation || continuation ? (
            <div className="load-more-row">
              <Button variant="outline" icon={<ArrowRight size={15} />} onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function dedupeCards(cards: Card[]): Card[] {
  const seen = new Set<string>();
  return cards.filter((card) => {
    const key = `${card.type}-${card.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
