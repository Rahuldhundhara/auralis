import { useMemo } from 'react';
import {
  AlertCircle,
  Download,
  FolderOpen,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import type { DownloadItem } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { confirmDialog, toast, useUiStore } from '../stores/ui';
import { formatBytes, formatDate, formatDuration, shuffleArray } from '../lib/format';
import { trackLikeDownloadItems } from '../lib/actions';
import { trackThumbnail } from '../lib/image';
import { Artwork, Button, EmptyState, IconButton } from '../components/primitives';

function VaultHeroArt() {
  return (
    <div className="vault-hero-art" aria-hidden="true">
      <svg className="vault-hero-waves" viewBox="0 0 760 300" preserveAspectRatio="none">
        <defs>
          <linearGradient id="vault-wave-fill" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#2ee39a" stopOpacity="0.02" />
            <stop offset="55%" stopColor="#2ee39a" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#2ee39a" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="vault-wave-line" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#2ee39a" stopOpacity="0.08" />
            <stop offset="55%" stopColor="#5cf0ad" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#2ee39a" stopOpacity="0.12" />
          </linearGradient>
        </defs>

        <path
          className="vault-wave-fill"
          d="M-20 300 C 80 250, 170 140, 330 120 C 470 102, 610 52, 780 10 L780 300 Z"
        />
        <path
          className="vault-wave-line"
          d="M-20 300 C 80 250, 170 140, 330 120 C 470 102, 610 52, 780 10"
        />
        <path className="vault-wave-line is-soft" d="M0 300 C 110 262, 230 180, 380 168 C 520 156, 650 122, 780 92" />
        <path className="vault-wave-line is-faint" d="M40 300 C 150 276, 260 224, 400 216 C 540 208, 670 188, 780 170" />

        <text className="vault-note vault-note-main" x="190" y="192">♫</text>
        <text className="vault-note vault-note-small" x="470" y="82">♪</text>
      </svg>

      <div className="vault-hero-message">
        <span className="vault-hero-line">Listen Anytime,</span>
        <span className="vault-hero-line is-second">
          Anywhere
          <svg className="vault-hero-heart" viewBox="0 0 24 24">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>
        </span>
        <svg className="vault-hero-underline" viewBox="0 0 220 14" preserveAspectRatio="none">
          <path d="M4 8 C 60 14, 140 14, 216 4" />
        </svg>
      </div>
    </div>
  );
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function statusLabel(item: DownloadItem): string {
  if (item.status === 'done') return 'Downloaded';
  if (item.status === 'downloading') return `Downloading ${Math.round(item.progress || 0)}%`;
  if (item.status === 'queued') return 'Queued';
  if (item.status === 'paused') return `Paused ${Math.round(item.progress || 0)}%`;
  if (item.status === 'cancelled') return 'Cancelled';
  return 'Failed';
}

export function VaultPage() {
  const downloads = useAppStore((state) => state.library.downloads);
  const appInfo = useAppStore((state) => state.appInfo);
  const removeDownload = useAppStore((state) => state.removeDownload);
  const clearDownloads = useAppStore((state) => state.clearDownloads);
  const refreshLibrary = useAppStore((state) => state.refreshLibrary);
  const navigate = useNavStore((state) => state.navigate);
  const openMenu = useUiStore((state) => state.openMenu);

  const done = useMemo(() => downloads.filter((item) => item.status === 'done'), [downloads]);
  const folder = appInfo?.downloadsDir || '';
  // Only the downloaded library is listed below the header.
  const visible = done;

  const play = (item: DownloadItem, shuffle = false) => {
    if (item.status !== 'done') return;
    const queue = shuffle ? shuffleArray(done.map((entry) => entry.track)) : done.map((entry) => entry.track);
    const start = shuffle ? 0 : Math.max(0, queue.findIndex((track) => track.id === item.track.id));
    usePlayerStore.getState().playQueue(queue, start);
  };

  const openFolder = () => {
    if (!folder) return;
    void window.auralis.shell.openPath(folder).then((error) => {
      if (error) toast(error, 'error');
    });
  };

  const remove = (item: DownloadItem, deleteFile: boolean) => {
    const run = async () => {
      await removeDownload(item.id, deleteFile);
      toast(deleteFile ? `Deleted “${item.track.title}” from disk.` : 'Removed from the download list.', 'success');
    };
    if (deleteFile) {
      confirmDialog({
        title: 'Delete download?',
        message: `The file will be deleted from “${folder}”. The song stays in your library and can be downloaded again.`,
        confirmLabel: 'Delete file',
        danger: true,
        onConfirm: run,
      });
    } else {
      void run();
    }
  };

  const clearAll = () => {
    confirmDialog({
      title: 'Clear all downloads?',
      message: `${downloads.length} entries will be removed and ${done.length} files will be deleted from disk. This cannot be undone.`,
      confirmLabel: 'Delete everything',
      danger: true,
      onConfirm: async () => {
        await clearDownloads(true);
        toast('Downloads cleared.', 'success');
      },
    });
  };

  const rowMenu = (event: React.MouseEvent, item: DownloadItem) => {
    const items: any[] = [];
    if (item.status === 'done') {
      items.push({ label: 'Play', icon: Play, onClick: () => play(item) });
      items.push({ label: 'Play next', icon: Play, onClick: () => usePlayerStore.getState().playNext(item.track) });
      items.push({ label: 'Add to queue', icon: Play, onClick: () => usePlayerStore.getState().addToQueue(item.track) });
      items.push({ separator: true });
      items.push({ label: 'Show in folder', icon: FolderOpen, onClick: () => void window.auralis.app.showItemInFolder(item.path) });
      items.push({ label: 'Open file', icon: Play, onClick: () => void window.auralis.shell.openPath(item.path) });
    }
    if (item.status === 'downloading' || item.status === 'queued') {
      items.push({
        label: 'Pause download',
        icon: Pause,
        onClick: () => {
          void window.auralis.player.pauseDownload(item.id);
          toast('Download paused. Resume it from this page.', 'info');
        },
      });
      items.push({
        label: 'Cancel download',
        icon: X,
        onClick: () => {
          void window.auralis.player.cancelDownload(item.id);
          toast('Download cancelled.', 'info');
        },
      });
    }
    if (item.status === 'paused') {
      items.push({
        label: 'Resume download',
        icon: Play,
        onClick: () => {
          void window.auralis.player.resumeDownload(item.id).then(() => refreshLibrary()).catch((error: any) => toast(`Could not resume: ${error?.message || error}`, 'error'));
        },
      });
      items.push({
        label: 'Cancel download',
        icon: X,
        onClick: () => {
          void window.auralis.player.cancelDownload(item.id);
          toast('Download cancelled.', 'info');
        },
      });
    }
    if (item.status === 'error' || item.status === 'cancelled') {
      items.push({
        label: 'Try again',
        icon: RefreshCw,
        onClick: () => {
          void useAppStore.getState().downloadTrack(item.track).then(() => refreshLibrary());
        },
      });
    }
    items.push({ separator: true }, ...trackLikeDownloadItems(item.track));
    items.push({ separator: true });
    items.push({ label: 'Remove from list', icon: X, onClick: () => remove(item, false) });
    items.push({ label: 'Delete file', icon: Trash2, danger: true, onClick: () => remove(item, true) });
    openMenu(event.clientX, event.clientY, items);
  };

  return (
    <div className="page downloads-page vault-page">
      <header className="vault-header">
        <VaultHeroArt />
        <div className="vault-header-content">
          <span className="vault-eyebrow">YOUR DOWNLOADED GIG..</span>
          <h1 className="vault-title">
            Down<span>loads</span>
          </h1>
          <p className="vault-subtitle">Your downloaded songs, ready to play anytime.</p>
          <div className="vault-actions">
            <Button
              variant="primary"
              icon={<Play size={16} fill="currentColor" />}
              disabled={!done.length}
              onClick={() => done.length && usePlayerStore.getState().playQueue(done.map((item) => item.track), 0)}
            >
              Play
            </Button>
            <Button
              variant="secondary"
              icon={<Shuffle size={16} />}
              disabled={!done.length}
              onClick={() => done.length && usePlayerStore.getState().playQueue(shuffleArray(done.map((item) => item.track)), 0)}
            >
              Shuffle
            </Button>
            <Button variant="outline" icon={<FolderOpen size={16} />} onClick={openFolder} disabled={!folder}>
              Open folder
            </Button>
            <Button variant="ghost" icon={<Trash2 size={16} />} onClick={clearAll} disabled={!downloads.length}>
              Clear all
            </Button>
          </div>
        </div>
      </header>

      {visible.length ? (
        <div className="download-list">
          {visible.map((item) => {
            const pending = item.status === 'downloading' || item.status === 'queued';
            const paused = item.status === 'paused';
            return (
              <div className={`download-row ${pending || paused ? 'is-active' : ''} ${item.status === 'error' ? 'is-error' : ''}`} key={item.id}>
                <button
                  type="button"
                  className="download-main"
                  onClick={() => (item.status === 'done' ? play(item) : undefined)}
                  disabled={item.status !== 'done'}
                >
                  <div className="download-art-wrap">
                    <Artwork src={trackThumbnail(item.track)} alt={item.track.title} className="download-art" />
                    {item.status === 'done' ? (
                      <span className="download-play">
                        <Play size={16} fill="currentColor" />
                      </span>
                    ) : pending ? (
                      <span className="download-play is-pending">
                        <Pause size={15} />
                      </span>
                    ) : (
                      <span className="download-play is-error">
                        <AlertCircle size={15} />
                      </span>
                    )}
                  </div>
                  <div className="download-text">
                    <span className="download-title">{item.track.title}</span>
                    <span className="download-artist">
                      {item.track.artists.map((artist) => artist.name).join(', ')}
                      {item.track.album?.name ? ` · ${item.track.album.name}` : ''}
                    </span>
                    <span className="download-file">
                      {item.path ? fileName(item.path) : statusLabel(item)}
                      {item.size ? ` · ${formatBytes(item.size)}` : ''}
                      {item.track.duration ? ` · ${formatDuration(item.track.duration)}` : ''}
                    </span>
                    {pending || paused ? (
                      <span className={`download-progress ${paused ? 'is-paused' : ''}`}>
                        <span style={{ width: `${Math.round(item.progress || 0)}%` }} />
                      </span>
                    ) : null}
                    {item.error ? <span className="download-error">{item.error}</span> : null}
                  </div>
                </button>
                <div className="download-meta">
                  <span className={`download-status status-${item.status}`}>{statusLabel(item)}</span>
                  <span className="download-date">{formatDate(item.createdAt)}</span>
                </div>
                <div className="download-actions">
                  {item.status === 'done' ? (
                    <>
                      <IconButton label="Show in folder" size="sm" onClick={() => void window.auralis.app.showItemInFolder(item.path)}>
                        <FolderOpen size={16} />
                      </IconButton>
                      <IconButton label="Play" size="sm" onClick={() => play(item)}>
                        <Play size={16} />
                      </IconButton>
                    </>
                  ) : pending ? (
                    <>
                      <IconButton
                        label="Pause download"
                        size="sm"
                        onClick={() => {
                          void window.auralis.player.pauseDownload(item.id);
                          toast('Download paused. Resume it from this page.', 'info');
                        }}
                      >
                        <Pause size={16} />
                      </IconButton>
                      <IconButton
                        label="Cancel download"
                        size="sm"
                        onClick={() => {
                          void window.auralis.player.cancelDownload(item.id);
                          toast('Download cancelled.', 'info');
                        }}
                      >
                        <X size={16} />
                      </IconButton>
                    </>
                  ) : paused ? (
                    <IconButton
                      label="Resume download"
                      size="sm"
                      onClick={() => {
                        void window.auralis.player.resumeDownload(item.id).then(() => refreshLibrary()).catch((error: any) => toast(`Could not resume: ${error?.message || error}`, 'error'));
                      }}
                    >
                      <Play size={16} />
                    </IconButton>
                  ) : (
                    <IconButton
                      label="Try again"
                      size="sm"
                      onClick={() => {
                        void useAppStore.getState().downloadTrack(item.track);
                      }}
                    >
                      <RefreshCw size={16} />
                    </IconButton>
                  )}
                  <IconButton label="More options" size="sm" onClick={(event) => rowMenu(event, item)}>
                    <MoreHorizontal size={17} />
                  </IconButton>
                  <IconButton label="Delete download" size="sm" onClick={() => remove(item, true)}>
                    <Trash2 size={16} />
                  </IconButton>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<Download size={28} />}
          title="No downloads yet"
          message="Use Download from any song's three-dot menu. Finished downloads appear here automatically and play offline."
          action={
            <Button variant="primary" onClick={() => navigate({ page: 'explore' })}>
              Find music to download
            </Button>
          }
        />
      )}
    </div>
  );
}
