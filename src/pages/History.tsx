import { CirclePlay, History, RefreshCw } from 'lucide-react';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { useUiStore } from '../stores/ui';
import { useAsync } from '../lib/useAsync';
import { Button, EmptyState, ErrorPanel, PageSkeleton } from '../components/primitives';
import { ShelfGrid } from '../components/MediaCard';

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
