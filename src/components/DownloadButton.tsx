import type { MouseEvent as ReactMouseEvent } from 'react';
import type { Track } from '@shared/types';
import { Download, FolderCheck, Hourglass, RotateCw } from 'lucide-react';
import { downloadTrackAction } from '../lib/actions';
import { useAppStore } from '../stores/app';
import { toast } from '../stores/ui';
import { IconButton } from './primitives';

const R = 10;
const CIRCUMFERENCE = 2 * Math.PI * R;

interface DownloadButtonProps {
  track: Track;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * One state-aware download icon. Shows a circular progress ring while a song
 * is downloading, an hourglass while it is queued, and a folder check when it
 * is available offline. Used in the mini player and in track rows.
 */
export function DownloadButton({ track, size = 'md', className = '' }: DownloadButtonProps) {
  const downloads = useAppStore((state) => state.library.downloads);
  const item = downloads.find((entry) => entry.track.id === track.id);
  const status = item?.status || 'idle';
  const progress = Math.max(0, Math.min(100, Number(item?.progress) || 0));

  const label =
    status === 'done'
      ? 'Show downloaded file'
      : status === 'queued'
        ? 'Download queued'
        : status === 'downloading'
          ? `Downloading ${Math.round(progress)}%`
          : status === 'error' || status === 'cancelled'
            ? 'Retry download'
            : 'Download';

  const onClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    // A download tap must not also play the song underneath the row.
    event.stopPropagation();
    if (status === 'done') {
      toast('This song is available in Downloads inside Auralis.', 'info');
      return;
    }
    if (status === 'queued') {
      toast('This song is queued for download.', 'info');
      return;
    }
    if (status === 'downloading') {
      toast(`Downloading “${track.title}” — ${Math.round(progress)}%.`, 'info');
      return;
    }
    void downloadTrackAction(track);
  };

  const icon =
    status === 'done' ? (
      <FolderCheck size={size === 'xs' ? 13 : size === 'md' ? 21 : 18} />
    ) : status === 'queued' ? (
      <Hourglass size={size === 'xs' ? 13 : size === 'md' ? 21 : 18} className="dl-queued" />
    ) : status === 'error' || status === 'cancelled' ? (
      <RotateCw size={size === 'xs' ? 13 : size === 'md' ? 21 : 18} />
    ) : (
      <Download size={size === 'xs' ? 13 : size === 'md' ? 21 : 18} />
    );

  return (
    <IconButton label={label} size={size} className={`download-state-btn ${className}`} onClick={onClick}>
      <span className="dl-ring-wrap">
        {icon}
        {status === 'downloading' ? (
          <svg className="dl-ring" viewBox="0 0 24 24" aria-hidden="true">
            <circle className="dl-ring-bg" cx="12" cy="12" r={R} />
            <circle
              className="dl-ring-value"
              cx="12"
              cy="12"
              r={R}
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={CIRCUMFERENCE * (1 - progress / 100)}
            />
          </svg>
        ) : null}
      </span>
    </IconButton>
  );
}
