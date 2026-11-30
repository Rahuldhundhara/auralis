import { useMemo } from 'react';
import {
  CirclePlay,
  Clock3,
  Heart,
  History,
  MoreHorizontal,
  Play,
  RefreshCw,
  Shuffle,
  Trash2,
} from 'lucide-react';
import type { Track } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { confirmDialog, useUiStore } from '../stores/ui';
import { prefetchTrack, showTrackMenu, toggleLikeTrack } from '../lib/actions';
import { formatDuration, shuffleArray, timeAgo } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { displayArtwork } from '../lib/image';
import { Artwork, Button, EmptyState, ErrorPanel, IconButton, PageSkeleton } from '../components/primitives';
import { ShelfGrid } from '../components/MediaCard';

const MOSAIC_GRADIENTS = [
  'linear-gradient(150deg, #4f7a3c, #1c2a14)',
  'linear-gradient(150deg, #3d8fa0, #143b4a)',
  'linear-gradient(150deg, #e0a24a, #7a3a2b)',
  'linear-gradient(150deg, #2ec4b6, #e07a3a)',
];

function dayNumber(timestamp: number): number {
  const date = new Date(timestamp);
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

function RecentMosaic({ tracks }: { tracks: Track[] }) {
  return (
    <div className="recent-mosaic">
      {MOSAIC_GRADIENTS.map((gradient, index) => (
        <div
          key={gradient}
          className="recent-mosaic-tile"
          style={{
            backgroundImage: tracks[index]?.thumbnail
              ? `url("${displayArtwork(tracks[index].thumbnail)}"), ${gradient}`
              : gradient,
          }}
        />
      ))}
    </div>
  );
}

export function RecentPage() {
  const recent = useAppStore((state) => state.library.recent);
  const events = useAppStore((state) => state.library.events);
  const liked = useAppStore((state) => state.library.liked);
  const clearRecent = useAppStore((state) => state.clearRecent);
  const session = useAppStore((state) => state.session);
  const navigate = useNavStore((state) => state.navigate);
  const openDialog = useUiStore((state) => state.openDialog);
  const current = usePlayerStore((state) => state.current);
  const playing = usePlayerStore((state) => state.playing);
  const likedIds = useMemo(() => new Set(liked.map((track) => track.id)), [liked]);

  const today = dayNumber(Date.now());

  const playCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.trackId, (counts.get(event.trackId) || 0) + 1);
    return counts;
  }, [events]);

  const groups = useMemo(() => {
    const latest = new Map<string, number>();
    for (const event of events) {
      latest.set(event.trackId, Math.max(latest.get(event.trackId) || 0, event.playedAt));
    }
    const buckets: Record<string, { label: string; items: Array<{ track: Track; at: number }> }> = {
      today: { label: 'Today', items: [] },
      yesterday: { label: 'Yesterday', items: [] },
      earlier: { label: 'Earlier this week', items: [] },
      older: { label: 'Older', items: [] },
    };
    recent.forEach((track, index) => {
      const at = latest.get(track.id) || Date.now() - index * 3_600_000;
      const diff = today - dayNumber(at);
      const key = diff <= 0 ? 'today' : diff === 1 ? 'yesterday' : diff <= 7 ? 'earlier' : 'older';
      buckets[key].items.push({ track, at });
    });
    let displayIndex = 0;
    return Object.values(buckets)
      .filter((bucket) => bucket.items.length)
      .map((bucket) => ({
        ...bucket,
        items: [...bucket.items]
          .sort((a, b) => b.at - a.at)
          .map((item) => ({ ...item, displayIndex: (displayIndex += 1) })),
      }));
  }, [recent, events, today]);

  const play = (shuffle = false) => {
    if (!recent.length) return;
    usePlayerStore.getState().playQueue(shuffle ? shuffleArray(recent) : recent, 0);
  };

  const playAt = (index: number) => usePlayerStore.getState().playQueue(recent, index);

  const clear = () => {
    confirmDialog({
      title: 'Clear listening history?',
      message: 'Recently played songs and play counts will be cleared from this PC. Your YouTube Music history is not affected.',
      confirmLabel: 'Clear history',
      danger: true,
      onConfirm: async () => {
        await clearRecent();
      },
    });
  };

  const openHistory = () => {
    if (session.hasCookies) navigate({ page: 'history' });
    else openDialog({ type: 'cookie' });
  };

  return (
    <div className="page recent-page recent-html-page">
      <section className="recent-hero">
        <div className="recent-mosaic-wrap">
          <RecentMosaic tracks={recent} />
          <span className="recent-hero-badge">
            <Clock3 size={26} />
          </span>
        </div>
        <div className="recent-hero-copy">
          <span className="recent-eyebrow">LISTENING HISTORY</span>
          <h1>Recently played</h1>
          <p>Pick up exactly where you left off. Auralis keeps your last 100 songs on this PC.</p>
          <div className="recent-hero-actions">
            <Button variant="primary" icon={<Play size={17} fill="currentColor" />} onClick={() => play(false)} disabled={!recent.length}>
              Play
            </Button>
            <IconButton label="Shuffle recent songs" variant="surface" onClick={() => play(true)} disabled={!recent.length}>
              <Shuffle size={19} />
            </IconButton>
            <Button variant="outline" icon={<CirclePlay size={17} />} onClick={openHistory}>
              YouTube history
            </Button>
            <IconButton label="Clear history" variant="surface" onClick={clear} disabled={!recent.length}>
              <Trash2 size={18} />
            </IconButton>
          </div>
        </div>
      </section>

      {recent.length ? (
        <section className="recent-table-card">
          <div className="recent-table-head">
            <span>#</span>
            <span>Title</span>
            <span>Album</span>
            <span>Played</span>
            <span>Time</span>
            <span />
          </div>
          {groups.map((group) => (
            <div className="recent-group" key={group.label}>
              <div className="recent-group-heading">
                {group.label} <span>{group.items.length} songs</span>
              </div>
              {group.items.map(({ track, at, displayIndex }, itemIndex) => {
                const index = Math.max(0, recent.findIndex((item) => item.id === track.id));
                const isCurrent = current?.id === track.id;
                const isLatest = group === groups[0] && itemIndex === 0;
                const count = playCounts.get(track.id) || 0;
                return (
                  <div
                    className={`recent-row ${isCurrent ? 'is-current' : ''} ${isLatest ? 'is-latest' : ''}`}
                    key={`${track.id}-${index}`}
                    onPointerEnter={() => prefetchTrack(track)}
                    onPointerDown={() => prefetchTrack(track)}
                  >
                    <div className="recent-row-index">
                      {isCurrent && playing ? (
                        <span className="recent-playing-bars" aria-label="Playing">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        <span>{displayIndex}</span>
                      )}
                    </div>
                    <button type="button" className="recent-row-main" onClick={() => playAt(index)}>
                      <Artwork src={track.thumbnail} alt={track.title} className="recent-row-art" />
                      <div className="recent-row-copy">
                        <span className="recent-row-title">
                          {track.title}
                          {count > 1 ? <em>×{count}</em> : null}
                        </span>
                        <span className="recent-row-artist">
                          {track.artists?.map((artist) => artist.name).join(', ') || 'Unknown artist'}
                        </span>
                      </div>
                    </button>
                    <span className="recent-row-album">{track.album?.name || ''}</span>
                    <span className={`recent-row-played ${isCurrent ? 'is-current' : ''}`}>
                      {isCurrent ? 'Now playing' : timeAgo(at)}
                    </span>
                    <span className="recent-row-duration">{formatDuration(track.duration)}</span>
                    <div className="recent-row-actions">
                      <button
                        type="button"
                        className={`recent-row-heart ${likedIds.has(track.id) ? 'is-liked' : ''}`}
                        aria-label={likedIds.has(track.id) ? 'Remove from liked songs' : 'Add to liked songs'}
                        onClick={(event) => {
                          event.stopPropagation();
                          void toggleLikeTrack(track);
                        }}
                      >
                        <Heart size={18} fill={likedIds.has(track.id) ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        className="recent-row-more"
                        aria-label="More options"
                        onClick={(event) => {
                          event.stopPropagation();
                          showTrackMenu(track, event, { trackIndex: index });
                        }}
                      >
                        <MoreHorizontal size={19} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ) : (
        <EmptyState
          icon={<Clock3 size={28} />}
          title="Nothing played yet"
          message="Songs you play will appear here so you can jump back in."
          action={
            <Button variant="primary" onClick={() => navigate({ page: 'home' })}>
              Go to Home
            </Button>
          }
        />
      )}
    </div>
  );
}

export function HistoryPage() {
  const session = useAppStore((state) => state.session);
  const navigate = useNavStore((state) => state.navigate);
  const openDialog = useUiStore((state) => state.openDialog);
  const { data, loading, error, reload } = useAsync(
    () => (session.hasCookies ? window.auralis.yt.history() : Promise.resolve({ shelves: [] } as Awaited<ReturnType<typeof window.auralis.yt.history>>)),
    [session.hasCookies],
  );

  if (!session.hasCookies) {
    return (
      <EmptyState
        icon={<History size={28} />}
        title="Connect YouTube Music to see your history"
        message="Your account history stays on YouTube. Auralis only reads it to show it here, and never uploads your local activity."
        action={
          <Button variant="primary" icon={<CirclePlay size={16} />} onClick={() => openDialog({ type: 'cookie' })}>
            Sign in
          </Button>
        }
      />
    );
  }

  return (
    <div className="page history-page">
      <header className="page-hero compact-hero">
        <div>
          <span className="eyebrow">
            <History size={14} /> YouTube Music
          </span>
          <h1>Listening history</h1>
          <p>Your recent plays across every device signed in to this account.</p>
        </div>
        <div className="page-hero-actions">
          <Button variant="outline" icon={<RefreshCw size={16} />} onClick={reload} disabled={loading}>
            Refresh
          </Button>
        </div>
      </header>
      {loading && !data ? <PageSkeleton /> : null}
      {error && !data ? <ErrorPanel message={error} retry={reload} /> : null}
      {data?.shelves.length ? <ShelfGrid shelves={data.shelves} /> : null}
      {data && !data.shelves.length && !loading ? (
        <EmptyState
          icon={<History size={26} />}
          title="No history found"
          message="Play something on YouTube Music and it will show up here."
          action={
            <Button variant="primary" onClick={() => navigate({ page: 'explore' })}>
              Explore Auralis
            </Button>
          }
        />
      ) : null}
    </div>
  );
}
