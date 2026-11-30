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
import { Artwork, Button, EmptyState, IconButton } from '../components/primitives';

function VaultSidePattern() {
  return (
    <svg className="vault-side-pattern" viewBox="0 0 940 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="vault-pattern-fill" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#2ee39a" stopOpacity="0.02" />
          <stop offset="46%" stopColor="#2ee39a" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#2ee39a" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="vault-pattern-stroke" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#2ee39a" stopOpacity="0.05" />
          <stop offset="52%" stopColor="#5cf0ad" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#2ee39a" stopOpacity="0.12" />
        </linearGradient>
      </defs>

      <path
        className="sweep-fill"
        d="M-60 520 C 180 510, 330 320, 620 196 C 780 130, 900 110, 980 60 L980 520 Z"
      />
      <path
        className="sweep-line line-one"
        d="M-60 520 C 180 510, 330 320, 620 196 C 780 130, 900 110, 980 60"
      />
      <path
        className="sweep-line line-two"
        d="M40 540 C 280 500, 420 280, 720 220 C 840 196, 925 200, 980 176"
      />
      <path
        className="sweep-fill sweep-fill-lower"
        d="M120 545 C 360 500, 520 350, 820 300 C 900 288, 950 300, 980 290 L980 520 Z"
      />
      <path
        className="sweep-line line-three"
        d="M260 545 C 500 500, 660 415, 980 430"
      />
      <path
        className="sparkle"
        d="M650 208 L654 220 L666 224 L654 228 L650 240 L646 228 L634 224 L646 220 Z"
      />
    </svg>
  );
}

function VaultFolderArt() {
  return (
    <svg className="vault-folder-art" viewBox="0 0 420 300" aria-hidden="true">
      <defs>
        <linearGradient id="vault-folder-face" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#123a2a" />
          <stop offset="55%" stopColor="#0b241a" />
          <stop offset="100%" stopColor="#07140f" />
        </linearGradient>
        <linearGradient id="vault-folder-edge" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6ff2bd" stopOpacity="0.75" />
          <stop offset="100%" stopColor="#1a8d5e" stopOpacity="0.3" />
        </linearGradient>
        <linearGradient id="vault-note-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8bffcd" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#23a86f" stopOpacity="0.55" />
        </linearGradient>
        <radialGradient id="vault-folder-halo">
          <stop offset="0%" stopColor="#2ee39a" stopOpacity="0.28" />
          <stop offset="62%" stopColor="#2ee39a" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#2ee39a" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle className="vault-folder-halo" cx="206" cy="196" r="112" fill="url(#vault-folder-halo)" />

      <ellipse
        className="vault-folder-orbit"
        cx="232"
        cy="182"
        rx="152"
        ry="56"
        fill="none"
        stroke="url(#vault-folder-edge)"
        strokeWidth="1.2"
        transform="rotate(-12 232 182)"
      />

      <g className="vault-folder-stack" transform="rotate(-6 206 190)">
        <path
          className="vault-folder-back"
          d="M112 108 L182 108 L202 126 L348 126 Q364 126 366 142 L352 226 Q349 242 332 242 L130 242 Q114 242 111 226 L98 142 Q96 126 112 126 Z"
          fill="#0a2419"
          stroke="url(#vault-folder-edge)"
          strokeOpacity="0.45"
          strokeWidth="1.2"
        />

        <g className="vault-folder-body">
          <path
            d="M86 122 L156 122 L176 140 L322 140 Q338 140 340 156 L326 240 Q323 256 306 256 L104 256 Q88 256 85 240 L72 156 Q70 140 86 140 Z"
            fill="url(#vault-folder-face)"
            stroke="url(#vault-folder-edge)"
            strokeWidth="1.6"
          />
          <path
            d="M86 142 L326 142 Q338 142 340 156 L326 240 Q323 255 306 255 L104 255 Q88 255 85 240 L72 156 Q70 142 86 142 Z"
            fill="rgba(46, 227, 154, 0.09)"
          />
        </g>

        <circle className="vault-arrow-glow" cx="206" cy="198" r="52" fill="url(#vault-folder-halo)" />

        <g className="vault-folder-arrow">
          <path d="M206 172 L206 224" />
          <path d="M185 203 L206 224 L227 203" />
        </g>
      </g>

      <g className="vault-note vault-note-top" transform="translate(316 38) scale(1.25)">
        <path d="M8 2 V22 A5 5 0 1 1 5 17 V6 L20 2 V18 A5 5 0 1 1 17 13 V0 Z" fill="url(#vault-note-fill)" />
      </g>
      <g className="vault-note vault-note-bottom" transform="translate(340 210) scale(1.15)">
        <path d="M6 2 V19 A5 5 0 1 1 3 15 V5 L17 1 V16 A5 5 0 1 1 14 12 V-1 Z" fill="url(#vault-note-fill)" />
      </g>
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
        <VaultSidePattern />
        <VaultFolderArt />
        <div className="vault-header-content">
          <span className="vault-eyebrow">YOUR OFFLINE MUSIC</span>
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
