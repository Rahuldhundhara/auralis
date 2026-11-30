import { useMemo } from 'react';
import {
  AlertCircle,
  Database,
  Download,
  FolderOpen,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Shuffle,
  Trash2,
  TrendingUp,
  UsersRound,
  X,
} from 'lucide-react';
import type { DownloadItem } from '@shared/types';
import { useAppStore } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { confirmDialog, toast, useUiStore } from '../stores/ui';
import { formatBytes, formatDate, formatDuration, shuffleArray } from '../lib/format';
import { trackLikeDownloadItems } from '../lib/actions';
import { Artwork, Button, EmptyState, IconButton } from '../components/primitives';

function VaultWaves() {
  return (
    <svg className="vault-waves" viewBox="0 0 940 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="vault-wave-stroke" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#2ee39a" stopOpacity="0.05" />
          <stop offset="55%" stopColor="#3ff0ad" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#2ee39a" stopOpacity="0.08" />
        </linearGradient>
      </defs>
      <path d="M-40 520 C 200 510, 330 280, 610 190 C 780 135, 890 125, 980 90" />
      <path d="M40 540 C 280 500, 420 280, 700 220 C 830 194, 920 200, 980 178" />
      <path d="M120 545 C 360 500, 520 340, 820 300 C 900 290, 950 300, 980 290" />
      <path d="M260 545 C 500 500, 650 410, 980 430" />
    </svg>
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
  const active = useMemo(
    () => downloads.filter((item) => item.status === 'downloading' || item.status === 'queued' || item.status === 'paused'),
    [downloads],
  );
  const totalBytes = done.reduce((sum, item) => sum + (item.size || 0), 0);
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
        <VaultWaves />
        <div className="vault-header-content">
          <span className="vault-eyebrow">
            <UsersRound size={13} /> OFFLINE LISTENING
          </span>
          <h1 className="vault-title">
            Vault <span>Core</span>
          </h1>
          <p className="vault-subtitle">Your downloaded songs, always with you.</p>
          <div className="vault-stats">
            <div className="vault-stat">
              <span className="vault-stat-icon">
                <Music2 size={19} />
              </span>
              <div>
                <strong>{done.length}</strong>
                <span>Songs in vault</span>
              </div>
            </div>
            <div className="vault-stat">
              <span className="vault-stat-icon">
                <Database size={19} />
              </span>
              <div>
                <strong>{formatBytes(totalBytes) || '0 B'}</strong>
                <span>On disk</span>
              </div>
            </div>
            <div className="vault-stat">
              <span className="vault-stat-icon">
                <TrendingUp size={19} />
              </span>
              <div>
                <strong>{active.length}</strong>
                <span>In progress</span>
              </div>
            </div>
          </div>
          <div className="vault-actions">
            <Button
              variant="primary"
              icon={<Play size={16} fill="currentColor" />}
              disabled={!done.length}
              onClick={() => done.length && usePlayerStore.getState().playQueue(done.map((item) => item.track), 0)}
            >
              Play vault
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
                    <Artwork src={item.track.thumbnail} alt={item.track.title} className="download-art" />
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
          title="Vault Core is empty"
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
