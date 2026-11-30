import { Clock3, Play, RefreshCw, Shuffle, Trash2 } from 'lucide-react';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { confirmDialog, useUiStore } from '../stores/ui';
import { formatLongDuration, shuffleArray, timeAgo } from '../lib/format';
import { proxiedArtwork } from '../lib/artwork';
import { useAsync } from '../lib/useAsync';
import { isAndroidShell } from '../lib/platform';
import { Artwork, Button, EmptyState, ErrorPanel, IconButton, PageSkeleton } from '../components/primitives';
import { ShelfGrid } from '../components/MediaCard';
import { TrackList } from '../components/TrackList';

export function RecentPage() {
  const recent = useAppStore((state) => state.library.recent);
  const clearRecent = useAppStore((state) => state.clearRecent);
  const navigate = useNavStore((state) => state.navigate);
  const duration = recent.reduce((sum, track) => sum + (track.duration || 0), 0);
  const cover = recent.find((track) => track.thumbnail)?.thumbnail;

  const play = (shuffle = false) => {
    if (!recent.length) return;
    usePlayerStore.getState().playQueue(shuffle ? shuffleArray(recent) : recent, 0);
  };

  const clear = () => {
    confirmDialog({
      title: 'Clear listening history?',
      message: `Recently played songs and play counts will be cleared from this ${isAndroidShell ? 'device' : 'PC'}. Your YouTube Music history is not affected.`,
      confirmLabel: 'Clear history',
      danger: true,
      onConfirm: async () => {
        await clearRecent();
      },
    });
  };

  return (
    <div className="page recent-page">
      <section className="detail-hero detail-hero-recent">
        <div className="detail-hero-bg" style={cover ? { backgroundImage: `url(${proxiedArtwork(cover)})` } : undefined} aria-hidden="true" />
        <div className="detail-hero-inner">
          <div className="detail-cover recent-cover">
            <Artwork src={cover} alt="Recently played" className="detail-art" />
            <span className="liked-cover-badge recent-cover-badge">
              <Clock3 size={32} />
            </span>
          </div>
          <div className="detail-copy">
            <span className="eyebrow">Listening history</span>
            <h1>Recently played</h1>
            <p className="detail-description">Pick up exactly where you left off. Auralis keeps your last 100 songs on this {isAndroidShell ? 'device' : 'PC'}.</p>
            <div className="detail-meta">
              <span className="detail-meta-item">{recent.length} songs</span>
              {duration ? (
                <span className="detail-meta-item">
                  <span className="meta-dot" /> {formatLongDuration(duration)}
                </span>
              ) : null}
            </div>
            <div className="detail-actions">
              <Button variant="primary" size="lg" icon={<Play size={19} fill="currentColor" />} onClick={() => play(false)} disabled={!recent.length}>
                Play
              </Button>
              <IconButton label="Shuffle recent songs" size="lg" variant="surface" onClick={() => play(true)} disabled={!recent.length}>
                <Shuffle size={19} />
              </IconButton>
              <IconButton label="Clear history" size="lg" variant="surface" onClick={clear} disabled={!recent.length}>
                <Trash2 size={18} />
              </IconButton>
            </div>
          </div>
        </div>
      </section>

      {recent.length ? (
        <section className="detail-tracks">
          <div className="shelf-list-card">
            <TrackList tracks={recent} showArt showAlbum />
          </div>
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

