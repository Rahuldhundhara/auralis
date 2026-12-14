import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Link2,
  LogIn,
  Plus,
  CirclePlay,
} from 'lucide-react';
import type { Card } from '@shared/types';
import { useAppStore, useVisiblePlaylists } from '../stores/app';
import { useNavStore } from '../stores/nav';
import { usePlayerStore } from '../stores/player';
import { useUiStore, type DialogState } from '../stores/ui';
import { toast } from '../stores/ui';
import { useUiStore as useUi } from '../stores/ui';
import { trackThumbnail } from '../lib/image';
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
              <Artwork src={playlist.cover || trackThumbnail(playlist.tracks[0])} alt={playlist.name} className="picker-art" />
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

  const submit = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await importPlaylist(url.trim());
      toast(`Imported ${result.imported} songs${result.skipped ? `, skipped ${result.skipped} duplicates` : ''}.`, 'success');
      navigate({ page: 'local', id: result.playlist.id });
      onClose();
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Import a playlist"
      subtitle="Paste a YouTube Music, Spotify or JioSaavn playlist link. Songs are matched to YouTube Music and saved here in the same order."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            disabled={!url.trim() || busy}
            icon={busy ? <Spinner size={16} /> : <Link2 size={16} />}
          >
            {busy ? 'Importing…' : 'Import playlist'}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>Playlist link or ID</span>
          <input
            autoFocus
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && void submit()}
            placeholder="https://music.youtube.com/playlist?list=... or open.spotify.com/playlist/... or jiosaavn.com/playlist/..."
            spellCheck={false}
          />
        </label>
        <p className="dialog-hint">
          Link any public YouTube Music, Spotify or JioSaavn playlist. Auralis saves a copy here — the original playlist is never changed. Spotify and JioSaavn songs are looked up on YouTube Music, so a rare track may be skipped if there is no match.
        </p>
        {error ? <p className="form-error">{error}</p> : null}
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
