import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Image as ImageIcon,
  Link2,
  LogIn,
  Plus,
  RefreshCw,
  RotateCcw,
  UploadCloud,
} from 'lucide-react';
import type {
  Card,
  PlaylistImportFailure,
  PlaylistImportProgress,
  PlaylistImportResult,
  Track,
} from '@shared/types';
import { useAppStore, useVisiblePlaylists } from '../stores/app';
import { useCloudStore } from '../stores/cloud';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useUiStore, type DialogState } from '../stores/ui';
import { toast } from '../stores/ui';
import { useUiStore as useUi } from '../stores/ui';
import { playlistCoverArtwork } from '../lib/playlistCover';
import {
  cleanupUnusedPlaylistCover,
  uploadPlaylistCover,
  validatePlaylistCoverFile,
} from '../lib/playlistCoverStorage';
import { Artwork, Button, IconButton, Modal, Spinner } from './primitives';
import { SearchField } from './SearchField';

function CreatePlaylistDialog({ track, onClose }: { track?: import('@shared/types').Track; onClose: () => void }) {
  const createPlaylist = useAppStore((state) => state.createPlaylist);
  const addToPlaylist = useAppStore((state) => state.addToPlaylist);
  const openDialog = useUiStore((state) => state.openDialog);
  const navigate = useNavStore((state) => state.navigate);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const playlist = await createPlaylist(name.trim(), description.trim());
      if (track) await addToPlaylist(playlist.id, track);
      toast(track ? `Created “${playlist.name}” and added the song.` : `Created “${playlist.name}”.`, 'success');
      navigate({ page: 'local', id: playlist.id });
      onClose();
    } catch (error: any) {
      toast(`Could not create the playlist: ${error?.message || error}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="New playlist"
      subtitle={track ? `“${track.title}” will be added automatically.` : 'Give your playlist a name and an optional description.'}
      footer={
        <>
          {!track ? (
            <Button
              variant="outline"
              onClick={() => openDialog({ type: 'import-playlist' })}
              icon={<Link2 size={16} />}
            >
              Import from link
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={!name.trim() || busy} icon={busy ? <Spinner size={16} /> : <Plus size={16} />}>
            {track ? 'Create and add' : 'Create playlist'}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} placeholder="Late night drive" onKeyDown={(event) => event.key === 'Enter' && void submit()} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea value={description} maxLength={500} rows={3} onChange={(event) => setDescription(event.target.value)} placeholder="What is this playlist for?" />
        </label>
      </div>
    </Modal>
  );
}

function RenamePlaylistDialog({ playlist, onClose }: { playlist: import('@shared/types').LocalPlaylist; onClose: () => void }) {
  const renamePlaylist = useAppStore((state) => state.renamePlaylist);
  const [name, setName] = useState(playlist.name);
  const [description, setDescription] = useState(playlist.description || '');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title="Edit playlist"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!name.trim() || busy}
            icon={busy ? <Spinner size={16} /> : undefined}
            onClick={async () => {
              setBusy(true);
              try {
                await renamePlaylist(playlist.id, name, description);
                toast('Playlist updated.', 'success');
                onClose();
              } catch (error: any) {
                toast(`Could not update the playlist: ${error?.message || error}`, 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea value={description} maxLength={500} rows={3} onChange={(event) => setDescription(event.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

function EditPlaylistCoverDialog({
  playlistId,
  name,
  kind,
  onClose,
}: {
  playlistId: string;
  name: string;
  kind: 'local' | 'cloud';
  onClose: () => void;
}) {
  const setPlaylistCover = useAppStore((state) => state.setPlaylistCover);
  const localPlaylist = useAppStore((state) =>
    state.library.playlists.find((playlist) => playlist.id === playlistId),
  );
  const cloudPlaylist = useCloudStore((state) =>
    state.playlists.find((playlist) => playlist.id === playlistId),
  );
  const uid = useCloudStore((state) => state.uid);
  const current = kind === 'local' ? localPlaylist : cloudPlaylist;
  const currentCover = playlistCoverArtwork(current);
  const isCustom = Boolean(current?.customCover);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const chooseFile = (file?: File | null) => {
    if (!file) return;
    const validation = validatePlaylistCoverFile(file);
    if (validation) {
      setError(validation);
      setSelectedFile(null);
      setPreviewUrl('');
      return;
    }
    setError(undefined);
    setProgress(0);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const save = async () => {
    if (!selectedFile || busy) return;
    if (!uid) {
      setError('Sign in before uploading a playlist cover.');
      return;
    }
    setBusy(true);
    setError(undefined);
    setProgress(4);
    let uploaded: Awaited<ReturnType<typeof uploadPlaylistCover>> | undefined;
    try {
      uploaded = await uploadPlaylistCover(uid, selectedFile, setProgress);
      await setPlaylistCover(playlistId, uploaded, kind);
      toast('Playlist cover updated.', 'success');
      onClose();
    } catch (err: any) {
      if (uploaded?.customCoverPath) {
        await cleanupUnusedPlaylistCover(uid, uploaded.customCoverPath);
      }
      setProgress(0);
      setError(err?.message || 'Could not update the playlist cover. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const restoreDefault = async () => {
    if (busy || !isCustom) return;
    setBusy(true);
    setError(undefined);
    try {
      await setPlaylistCover(playlistId, null, kind);
      toast('Automatic playlist cover restored.', 'success');
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not restore the automatic cover. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const preview = previewUrl || currentCover;

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title="Edit playlist cover"
      subtitle={`${name} · ${isCustom ? 'Custom cover' : 'Automatic cover'}`}
      width={640}
      className="cover-modal"
      footer={
        <>
          <Button
            variant="outline"
            icon={<RotateCcw size={15} />}
            onClick={() => void restoreDefault()}
            disabled={!isCustom || busy}
          >
            Restore default
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={busy ? <Spinner size={16} /> : <Check size={16} />}
            onClick={() => void save()}
            disabled={!selectedFile || busy}
          >
            {busy ? (progress > 0 && progress < 100 ? `Uploading ${progress}%` : 'Saving…') : 'Save cover'}
          </Button>
        </>
      }
    >
      <div className="cover-dialog">
        <div className={`cover-preview${selectedFile ? ' is-new-preview' : ''}`}>
          {preview ? (
            <Artwork src={preview} alt={`${name} cover preview`} className="cover-preview-art" />
          ) : (
            <span className="cover-preview-empty">
              <ImageIcon size={34} />
            </span>
          )}
          <span className="cover-preview-label">
            {selectedFile ? 'New cover preview' : isCustom ? 'Custom cover' : 'Automatic cover'}
          </span>
        </div>
        <div className="cover-controls">
          <strong className="cover-controls-title">{name}</strong>
          <p className="dialog-hint cover-controls-hint">
            {isCustom
              ? 'Your custom cover is shown everywhere this playlist appears and synced to your Auralis account.'
              : 'Auralis chooses this cover automatically from the playlist songs. Pick an image to override it.'}
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
            className="cover-file-input"
            aria-label="Choose cover image"
            disabled={busy}
            onChange={(event) => {
              chooseFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <button
            type="button"
            className="cover-choose-button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadCloud size={16} />
            <span>{isCustom ? 'Change image' : 'Choose image'}</span>
          </button>
          {selectedFile ? (
            <span className="cover-selected-file">
              {selectedFile.name} · {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
            </span>
          ) : null}
          <p className="dialog-hint">
            JPG, PNG, WebP, GIF or AVIF, up to 12 MB. Same image bytes are reused, and replaced covers are
            cleaned up when no playlist still uses them.
          </p>
          {busy && progress > 0 ? (
            <div className="cover-progress" role="status" aria-live="polite">
              <div className="cover-progress-bar">
                <i style={{ width: `${Math.min(100, progress)}%` }} />
              </div>
              <span>{progress >= 100 ? 'Saving to your account…' : `Uploading cover… ${progress}%`}</span>
            </div>
          ) : null}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function AddToPlaylistDialog({ track, onClose }: { track: import('@shared/types').Track; onClose: () => void }) {
  const playlists = useVisiblePlaylists();
  const addToPlaylist = useAppStore((state) => state.addToPlaylist);
  const openDialog = useUiStore((state) => state.openDialog);
  const [busyId, setBusyId] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title="Add to playlist" subtitle={`“${track.title}”`}>
      <div className="playlist-picker">
        <button
          type="button"
          className="playlist-picker-new"
          onClick={() => openDialog({ type: 'create-playlist', track })}
        >
          <span className="picker-new-icon">
            <Plus size={18} />
          </span>
          <span>New playlist</span>
        </button>
        {playlists.map((playlist) => {
          const contains = playlist.tracks.some((item) => item.id === track.id);
          return (
            <button
              type="button"
              key={playlist.id}
              className="playlist-picker-row"
              disabled={contains || busyId === playlist.id}
              onClick={async () => {
                setBusyId(playlist.id);
                try {
                  await addToPlaylist(playlist.id, track);
                  toast(`Added to “${playlist.name}”.`, 'success');
                  onClose();
                } catch (error: any) {
                  toast(`Could not add the song: ${error?.message || error}`, 'error');
                } finally {
                  setBusyId(null);
                }
              }}
            >
              <Artwork src={playlistCoverArtwork(playlist)} alt={playlist.name} className="picker-art" />
              <span className="picker-text">
                <span className="picker-name">{playlist.name}</span>
                <span className="picker-meta">{playlist.tracks.length} songs</span>
              </span>
              {busyId === playlist.id ? <Spinner size={16} /> : contains ? <Check size={17} className="check-icon" /> : null}
            </button>
          );
        })}
        {!playlists.length ? <p className="dialog-hint">You have no playlists yet. Create one to start collecting songs.</p> : null}
      </div>
    </Modal>
  );
}

function DialogContent({ dialog, onClose }: { dialog: DialogState; onClose: () => void }) {
  switch (dialog.type) {
    case 'create-playlist':
      return <CreatePlaylistDialog track={dialog.track} onClose={onClose} />;
    case 'import-playlist':
      return <ImportPlaylistDialog onClose={onClose} />;
    case 'rename-playlist':
      return <RenamePlaylistDialog playlist={dialog.playlist} onClose={onClose} />;
    case 'edit-playlist-cover':
      return (
        <EditPlaylistCoverDialog
          playlistId={dialog.playlistId}
          name={dialog.name}
          kind={dialog.kind}
          onClose={onClose}
        />
      );
    case 'add-to-playlist':
      return <AddToPlaylistDialog track={dialog.track} onClose={onClose} />;
    case 'confirm':
      return <ConfirmDialog dialog={dialog} onClose={onClose} />;
    default:
      return null;
  }
}

function ImportPlaylistDialog({ onClose }: { onClose: () => void }) {
  const importPlaylist = useAppStore((state) => state.importPlaylist);
  const navigate = useNavStore((state) => state.navigate);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [progress, setProgress] = useState<PlaylistImportProgress | undefined>();
  const [result, setResult] = useState<PlaylistImportResult | undefined>();
  const [retryingCount, setRetryingCount] = useState(0);

  useEffect(
    () =>
      window.auralis.events.onPlaylistImportProgress((next) => {
        setProgress(next);
      }),
    [],
  );

  const runImport = async (retry = false) => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    setProgress(undefined);
    const retryItems: PlaylistImportFailure[] | undefined =
      retry && result?.failed.length ? result.failed : undefined;
    const retryCount = retryItems?.length || 0;
    if (retry) setRetryingCount(retryCount);
    try {
      const previous = result;
      const rawOutcome = await importPlaylist(url.trim(), retryItems);
      const outcome: PlaylistImportResult =
        retry && previous
          ? {
              ...rawOutcome,
              imported: previous.imported + rawOutcome.imported,
              total: previous.total,
              skipped: previous.skipped + rawOutcome.skipped,
            }
          : rawOutcome;
      setResult(outcome);
      if (outcome.failed.length) {
        if (retry) {
          toast(
            `Retried ${retryCount} songs: added ${rawOutcome.imported}; ${outcome.failed.length} still failed.`,
            'error',
          );
        } else {
          toast(
            `Imported ${outcome.imported} of ${outcome.total} songs; ${outcome.failed.length} need a retry.`,
            outcome.imported ? 'info' : 'error',
          );
        }
        return;
      }
      if (retry) {
        toast(
          `Retry complete: added ${rawOutcome.imported} of ${retryCount} songs.`,
          'success',
        );
      } else {
        toast(
          `Imported ${outcome.imported} songs${outcome.skipped ? `, skipped ${outcome.skipped} duplicates` : ''}.`,
          'success',
        );
      }
      navigate({ page: 'local', id: outcome.playlist.id });
      onClose();
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const percent = progress
    ? progress.total
      ? Math.min(100, Math.round((progress.processed / progress.total) * 100))
      : progress.stage === 'complete'
        ? 100
        : 12
    : 0;
  const hasFailed = Boolean(result?.failed.length);

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title="Import a playlist"
      subtitle="Paste a YouTube Music, Spotify or JioSaavn playlist link. Every page is loaded and saved in the same order."
      width={620}
      className="import-modal"
      footer={
        hasFailed ? (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Close
            </Button>
            {result?.playlist.tracks.length ? (
              <Button
                variant="outline"
                onClick={() => {
                  navigate({ page: 'local', id: result.playlist.id });
                  onClose();
                }}
                disabled={busy}
              >
                Open playlist
              </Button>
            ) : null}
            <Button
              variant="primary"
              icon={busy ? <Spinner size={16} /> : <RefreshCw size={16} />}
              onClick={() => void runImport(true)}
              disabled={busy}
            >
              {busy
                ? 'Retrying…'
                : `Retry failed (${result?.failed.length || 0})`}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void runImport(false)}
              disabled={!url.trim() || busy}
              icon={busy ? <Spinner size={16} /> : <Link2 size={16} />}
            >
              {busy ? 'Importing…' : 'Import playlist'}
            </Button>
          </>
        )
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>Playlist link or ID</span>
          <input
            autoFocus
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && !hasFailed && void runImport(false)}
            placeholder="https://music.youtube.com/playlist?list=... or open.spotify.com/playlist/... or jiosaavn.com/playlist/..."
            spellCheck={false}
            disabled={busy || hasFailed}
          />
        </label>
        <p className="dialog-hint">
          Link any public YouTube Music, Spotify or JioSaavn playlist. Auralis saves a copy here — the
          original playlist is never changed. Spotify and JioSaavn songs are looked up on YouTube Music;
          unmatched songs are reported separately so you can retry just those.
        </p>

        {busy ? (
          <div className="import-progress" role="status" aria-live="polite">
            <div className="import-progress-head">
              <span>{progress?.message || (retryingCount ? 'Retrying failed songs…' : 'Loading playlist…')}</span>
              <span>
                {progress?.total
                  ? `${progress.processed}/${progress.total}`
                  : progress?.imported !== undefined
                    ? `${progress.imported} matched`
                    : ''}
              </span>
            </div>
            <div
              className={`import-progress-bar${progress?.total ? '' : ' is-indeterminate'}`}
              aria-hidden="true"
            >
              <i style={progress?.total ? { width: `${percent}%` } : undefined} />
            </div>
            {progress?.failed ? (
              <span className="import-progress-failed">{progress.failed} not matched yet</span>
            ) : null}
          </div>
        ) : null}

        {hasFailed && result ? (
          <div className="import-summary">
            <p>
              <strong>Imported {result.imported}</strong> of {result.total} songs
              {result.skipped ? ` · ${result.skipped} duplicates skipped` : ''} ·{' '}
              <strong className="is-failed">{result.failed.length} failed</strong>
            </p>
            <div className="import-failed-list" aria-label="Songs that could not be matched">
              {result.failed.map((item, index) => (
                <div className="import-failed-row" key={`${item.title}-${item.artist}-${index}`}>
                  <span className="import-failed-title">{item.title}</span>
                  <span className="import-failed-artist">{item.artist || 'Unknown artist'}</span>
                  <span className="import-failed-reason">{item.reason || 'No match'}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function ConfirmDialog({ dialog, onClose }: { dialog: Extract<DialogState, { type: 'confirm' }>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title={dialog.title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={dialog.danger ? 'danger' : 'primary'}
            disabled={busy}
            icon={busy ? <Spinner size={16} /> : undefined}
            onClick={async () => {
              setBusy(true);
              try {
                await dialog.onConfirm();
                onClose();
              } catch (error: any) {
                toast(error?.message || 'Action failed.', 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            {dialog.confirmLabel || 'Confirm'}
          </Button>
        </>
      }
    >
      <p className="confirm-message">{dialog.message}</p>
    </Modal>
  );
}

export function DialogHost() {
  const dialog = useUiStore((state) => state.dialog);
  const closeDialog = useUiStore((state) => state.closeDialog);
  if (!dialog) return null;
  return <DialogContent key={dialog.type === 'confirm' ? dialog.title : dialog.type} dialog={dialog} onClose={closeDialog} />;
}
